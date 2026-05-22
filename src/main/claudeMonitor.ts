// Claude Code 用量监控 — 解析 ~/.claude/projects/<encoded-cwd>/<sessionId>.jsonl
// 关键设计：每个 pane 绑定到 **一个具体的 sessionId（jsonl 文件）**，而非 cwd
// 这样上下文不会因为同目录多次启动 Claude 而错误累加

import { ipcMain, BrowserWindow } from 'electron'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { homedir, tmpdir } from 'os'
import { clearPendingApprovals } from './floatingBall'

export interface ClaudeState {
  sessionId: string | null         // jsonl 文件名（去 .jsonl）
  jsonlPath: string | null

  model: string | null
  isWorking: boolean
  currentTool: string | null
  toolUseCount: number

  // Token 统计（累计本会话）
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number

  // 当前上下文窗口占用（最后一条 message 的 input + cache）
  contextTokens: number
  contextLimit: number             // 推断的窗口大小：200K / 1M

  // 来自 Stop hook 的更精确数据
  hookContextWindowSize?: number
  hookUsedPercentage?: number      // 0-100
  hookCostUsd?: number

  todos: { content: string; status: string }[]
  gitBranch: string | null
}

interface PaneMonitor {
  paneId: number
  cwd: string
  jsonlPath: string | null
  filePos: number
  lastMtime: number
  lastCheck: number
  bindTime: number             // bind 时的时间戳，用于只查找此后创建的文件
  state: ClaudeState
  countedRequestIds: Set<string>
  locked: boolean
}

const monitors = new Map<number, PaneMonitor>()

function emptyState(): ClaudeState {
  return {
    sessionId: null,
    jsonlPath: null,
    model: null,
    isWorking: false,
    currentTool: null,
    toolUseCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    contextTokens: 0,
    contextLimit: 1_000_000,
    todos: [],
    gitBranch: null,
  }
}

function encodeCwd(cwd: string): string {
  // Claude Code 的项目目录命名：非字母数字 → '-'
  let s = cwd
  if (s.startsWith('\\\\?\\')) s = s.slice(4)
  let result = ''
  for (const ch of s) {
    if (/[A-Za-z0-9.]/.test(ch)) result += ch
    else result += '-'
  }
  return result
}

function findLatestJsonl(cwd: string, afterTimestamp?: number): string | null {
  if (!cwd) return null
  const home = homedir()
  const encoded = encodeCwd(cwd)
  const candidates = [
    join(home, '.claude-internal', 'projects', encoded),
    join(home, '.claude', 'projects', encoded),
  ]
  let best: { path: string; birthtime: number; mtime: number } | null = null
  for (const dir of candidates) {
    if (!existsSync(dir)) continue
    try {
      const files = readdirSync(dir).filter(n => n.endsWith('.jsonl'))
      for (const name of files) {
        const fp = join(dir, name)
        try {
          const st = statSync(fp)
          if (st.size === 0) continue
          const birth = st.birthtimeMs || st.mtimeMs
          // 优先找 bind 时刻之后创建的文件（新会话）
          if (afterTimestamp && birth > afterTimestamp) {
            if (!best || birth > best.birthtime) {
              best = { path: fp, birthtime: birth, mtime: st.mtimeMs }
            }
          } else if (!afterTimestamp) {
            // 无时间约束时，按 mtime 降序（旧行为兜底）
            if (!best || st.mtimeMs > best.mtime) {
              best = { path: fp, birthtime: birth, mtime: st.mtimeMs }
            }
          }
        } catch {}
      }
    } catch {}
  }
  // 如果没找到 afterTimestamp 之后创建的，退而求其次找最近修改的
  if (!best && afterTimestamp) {
    return findLatestJsonl(cwd) // 不传 afterTimestamp，用旧逻辑兜底
  }
  return best?.path || null
}

function inferContextLimit(model: string | null, contextTokens: number): number {
  // 如果实测 token 超过 200K，必然是 1M 窗口
  if (contextTokens > 200_000) return 1_000_000

  // 优先从 settings.json 读取用户选择的模型
  const settingsModel = readSettingsModel()
  if (settingsModel && is1MModel(settingsModel)) return 1_000_000

  // 退而求其次，看 jsonl 中的 model 字段
  if (model && is1MModel(model)) return 1_000_000

  // 如果明确检测到旧小模型（haiku-3, sonnet-3.5 旧版等），才返回 200K
  if (model && /haiku-3|sonnet-3\.5|claude-3-/.test(model)) return 200_000

  // 默认 1M（当前所有 Claude 4.x 模型都是 1M 窗口）
  return 1_000_000
}

// 判断模型是否是 1M 上下文窗口
function is1MModel(model: string): boolean {
  if (model.includes('[1m]') || model.includes('1m')) return true
  if (model.includes('opus')) return true
  if (/claude-sonnet-4|claude-4|sonnet-4/i.test(model)) return true
  if (/1000k|1024k/i.test(model)) return true
  return false
}

// 读取 claude/claude-internal settings.json 中的 model 字段
function readSettingsModel(): string | null {
  const home = homedir()
  const candidates = [
    join(home, '.claude-internal', 'settings.json'),
    join(home, '.claude', 'settings.json'),
  ]
  for (const fp of candidates) {
    try {
      if (existsSync(fp)) {
        const content = readFileSync(fp, 'utf-8')
        const obj = JSON.parse(content)
        if (obj.model && typeof obj.model === 'string') return obj.model
      }
    } catch {}
  }
  return null
}

function readHookData(): any | null {
  try {
    const path = join(tmpdir(), 'ccmux_hud.json')
    if (!existsSync(path)) return null
    const content = readFileSync(path, 'utf-8')
    return JSON.parse(content)
  } catch {
    return null
  }
}

function processJsonlLine(line: string, state: ClaudeState, countedReqs: Set<string>) {
  let obj: any
  try {
    obj = JSON.parse(line)
  } catch {
    return
  }

  // model
  if (obj.model && typeof obj.model === 'string') {
    state.model = obj.model
  }
  if (obj.message?.model && typeof obj.message.model === 'string') {
    state.model = obj.message.model
  }

  // git_branch
  if (obj.gitBranch && typeof obj.gitBranch === 'string') {
    state.gitBranch = obj.gitBranch
  }

  // assistant message → 提取 token 用量 + tool_use
  if (obj.type === 'assistant' && obj.message) {
    const usage = obj.message.usage
    const reqId = obj.requestId || obj.message.id
    if (usage && reqId && !countedReqs.has(reqId)) {
      countedReqs.add(reqId)
      // output_tokens 是增量（每次请求产出的 token）→ 累加
      state.outputTokens += usage.output_tokens || 0
      // cache 相关也是增量
      state.cacheReadTokens += usage.cache_read_input_tokens || 0
      state.cacheCreationTokens += usage.cache_creation_input_tokens || 0

      // input_tokens 是该请求的完整输入大小（system prompt + 历史 + 当前）
      // 取最新值而非累加 —— 它代表"当前上下文窗口占用量"
      state.inputTokens = usage.input_tokens || 0

      // 当前上下文 = 最新请求的 input_tokens（含 system + history + cache_read）
      state.contextTokens = (usage.input_tokens || 0)
        + (usage.cache_read_input_tokens || 0)
    }

    // 检测 tool_use
    const content = obj.message.content
    if (Array.isArray(content)) {
      for (const item of content) {
        if (item.type === 'tool_use') {
          state.currentTool = item.name
          state.toolUseCount += 1

          // TodoWrite 特殊处理
          if (item.name === 'TodoWrite' && item.input?.todos) {
            state.todos = item.input.todos.map((t: any) => ({
              content: t.content || '',
              status: t.status || 'pending',
            }))
          }
        }
      }
    }
    state.isWorking = false
  }

  // user message with tool_result → 工具完成
  if (obj.type === 'user' && obj.message?.content) {
    const content = obj.message.content
    if (Array.isArray(content) && content.some((c: any) => c.type === 'tool_result')) {
      state.currentTool = null
    }
    // user message 发出后 → Claude 正在思考/处理
    state.isWorking = true
  }
}

function tickMonitor(monitor: PaneMonitor) {
  const now = Date.now()
  if (now - monitor.lastCheck < 500) return  // 节流 500ms
  monitor.lastCheck = now

  // 1. 如果还没锁定 jsonl，持续查找最新创建的文件（bind 之后创建的优先）
  if (!monitor.locked && monitor.cwd) {
    const found = findLatestJsonl(monitor.cwd, monitor.bindTime)
    if (found && found !== monitor.jsonlPath) {
      monitor.jsonlPath = found
      monitor.filePos = 0
      monitor.lastMtime = 0
      monitor.state = emptyState()
      monitor.countedRequestIds.clear()

      const fileName = found.split(/[\\/]/).pop() || ''
      monitor.state.sessionId = fileName.replace(/\.jsonl$/, '')
      monitor.state.jsonlPath = found
      // 不立即 lock — 等文件被写入新内容后再 lock（避免锁定到旧文件）
    }
  }

  if (!monitor.jsonlPath) return

  // 2. 检查 mtime
  let stat: ReturnType<typeof statSync>
  try {
    stat = statSync(monitor.jsonlPath)
  } catch {
    return
  }

  if (stat.mtimeMs === monitor.lastMtime && stat.size === monitor.filePos) return
  monitor.lastMtime = stat.mtimeMs

  // 3. 增量读取新内容
  if (stat.size < monitor.filePos) {
    // 文件被截断，重置
    monitor.filePos = 0
    monitor.state = emptyState()
    monitor.countedRequestIds.clear()
  }

  try {
    const fd = require('fs').openSync(monitor.jsonlPath, 'r')
    const remaining = stat.size - monitor.filePos
    if (remaining > 0) {
      const buf = Buffer.alloc(remaining)
      require('fs').readSync(fd, buf, 0, remaining, monitor.filePos)
      const text = buf.toString('utf-8')
      const lines = text.split('\n').filter(Boolean)
      for (const line of lines) {
        processJsonlLine(line, monitor.state, monitor.countedRequestIds)
      }
      monitor.filePos = stat.size
      // 文件有新内容写入，说明这确实是活跃的当前会话，锁定它
      if (!monitor.locked && lines.length > 0) {
        monitor.locked = true
      }
    }
    require('fs').closeSync(fd)
  } catch {}

  // 4. 推断 context limit
  monitor.state.contextLimit = inferContextLimit(monitor.state.model, monitor.state.contextTokens)

  // 5. 合并 hook 数据
  const hook = readHookData()
  if (hook) {
    const hookCwd = (hook.cwd || '').replace(/\\\\/g, '\\')
    if (!hookCwd || hookCwd.toLowerCase() === monitor.cwd.toLowerCase()) {
      if (hook.context_window_size) monitor.state.hookContextWindowSize = hook.context_window_size
      if (hook.used_percentage != null) monitor.state.hookUsedPercentage = hook.used_percentage
      if (hook.total_cost != null) monitor.state.hookCostUsd = hook.total_cost
      if (hook.total_input_tokens) monitor.state.contextTokens = hook.total_input_tokens
    }
  }
}

export function setupClaudeMonitorIPC() {
  ipcMain.handle('claude:bind', (_event, paneId: number, cwd: string) => {
    let m = monitors.get(paneId)
    if (!m) {
      m = {
        paneId,
        cwd,
        jsonlPath: null,
        filePos: 0,
        lastMtime: 0,
        lastCheck: 0,
        bindTime: Date.now(),
        state: emptyState(),
        countedRequestIds: new Set(),
        locked: false,
      }
      monitors.set(paneId, m)
    } else if (m.cwd !== cwd && !m.locked) {
      m.cwd = cwd
      // cwd 变化时重置 bindTime，重新搜索该目录下新文件
      m.bindTime = Date.now()
      m.jsonlPath = null
      m.filePos = 0
      m.state = emptyState()
      m.countedRequestIds.clear()
    }
    tickMonitor(m)
    return m.state
  })

  ipcMain.handle('claude:unbind', (_event, paneId: number) => {
    monitors.delete(paneId)
  })

  ipcMain.handle('claude:state', (_event, paneId: number) => {
    const m = monitors.get(paneId)
    if (!m) return null
    tickMonitor(m)
    return m.state
  })

  // 强制重新查找 jsonl（用户手动刷新或 Claude 重新启动了会话）
  ipcMain.handle('claude:rescan', (_event, paneId: number) => {
    const m = monitors.get(paneId)
    if (!m) return null
    m.locked = false
    m.jsonlPath = null
    m.filePos = 0
    m.bindTime = Date.now()
    m.state = emptyState()
    m.countedRequestIds.clear()
    tickMonitor(m)
    return m.state
  })

  // 后台轮询：每秒推送状态变化给所有渲染进程
  let prevAnyWorking = false
  setInterval(() => {
    const states: Record<number, ClaudeState> = {}
    let anyWorking = false
    for (const [id, m] of monitors) {
      tickMonitor(m)
      states[id] = m.state
      if (m.state.isWorking || m.state.currentTool) anyWorking = true
    }
    // 状态从"非工作"变为"工作" → 说明用户在终端授权了，清除悬浮球 badge
    if (anyWorking && !prevAnyWorking) {
      clearPendingApprovals()
    }
    prevAnyWorking = anyWorking

    BrowserWindow.getAllWindows().forEach(win => {
      win.webContents.send('claude:update', states)
    })
  }, 1000)
}
