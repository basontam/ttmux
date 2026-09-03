// Claude Code 用量监控 — 解析 ~/.claude/projects/<encoded-cwd>/<sessionId>.jsonl
// 关键设计：每个 pane 绑定到 **一个具体的 sessionId（jsonl 文件）**，而非 cwd
// 这样上下文不会因为同目录多次启动 Claude 而错误累加

import { app, ipcMain, BrowserWindow } from 'electron'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { homedir, tmpdir } from 'os'
import { clearPendingApprovals, pushBallEvent, getFloatingBallWindow } from './floatingBall'
import { parseRelayPayload, applyRelayPayload } from './usageRelay'

/** 远端（SSH）monitor 超过这么久没有收到回传就视为会话已结束 */
export const REMOTE_STALE_MS = 30 * 60 * 1000

/** 远端会话最近一次回传在此窗口内时，本地 bind 不得抢占；首要防线是 agentProcess.ts 里对远程启动器（ssh/wsl/…）的排除，此宽限是纵深防御 */
export const REMOTE_BIND_GRACE_MS = 60 * 1000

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

  // 远端（SSH）会话经 OSC 带内回传的额外信息
  source?: 'local' | 'remote'
  host?: string
  rateLimits?: {
    fiveHour?: { usedPct: number; resetsAt: number | null }
    sevenDay?: { usedPct: number; resetsAt: number | null }
  }
}

export interface UsageSnapshot {
  timestamp: number
  contextTokens: number
  outputTokens: number
  cacheReadTokens: number
  costUsd: number | null
  toolName: string | null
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
  usageHistory: UsageSnapshot[]  // 时序快照，最近 200 个数据点
  source: 'local' | 'remote'
  lastIngest: number             // 远端：最后一次收到 OSC 回传的时间
}

const monitors = new Map<number, PaneMonitor>()

// 主窗口当前活跃的 pane；悬浮球优先显示它的会话
let activePaneId: number | null = null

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

function findLatestJsonlAny(): string | null {
  const home = homedir()
  const roots = [
    join(home, '.claude-internal', 'projects'),
    join(home, '.claude', 'projects'),
  ]
  let best: { path: string; mtime: number } | null = null
  for (const root of roots) {
    if (!existsSync(root)) continue
    try {
      for (const dir of readdirSync(root)) {
        const dirPath = join(root, dir)
        try {
          if (!statSync(dirPath).isDirectory()) continue
          for (const file of readdirSync(dirPath).filter((n: string) => n.endsWith('.jsonl'))) {
            const fp = join(dirPath, file)
            try {
              const st = statSync(fp)
              if (st.size === 0) continue
              if (!best || st.mtimeMs > best.mtime) {
                best = { path: fp, mtime: st.mtimeMs }
              }
            } catch {}
          }
        } catch {}
      }
    } catch {}
  }
  // 也扫描 Codex 目录
  const codexResult = findLatestCodexJsonl()
  if (codexResult && (!best || codexResult.mtime > best.mtime)) {
    best = codexResult
  }
  return best?.path || null
}

// 查找最近的 Codex session JSONL（按 mtime）
// Codex 路径: ~/.codex[-internal]/sessions/YYYY/MM/DD/rollout-*.jsonl
function findLatestCodexJsonl(afterTimestamp?: number, cwd?: string): { path: string; mtime: number } | null {
  const home = homedir()
  const codexRoots = [
    join(home, '.codex', 'sessions'),
    join(home, '.codex-internal', 'sessions'),
  ]
  let best: { path: string; mtime: number } | null = null
  for (const sessRoot of codexRoots) {
    if (!existsSync(sessRoot)) continue
    try {
      // 遍历 YYYY/MM/DD 结构 — 只看最近几个日期目录
      const years = readdirSync(sessRoot).filter(n => /^\d{4}$/.test(n)).sort().reverse().slice(0, 2)
      for (const year of years) {
        const yearDir = join(sessRoot, year)
        if (!existsSync(yearDir)) continue
        const months = readdirSync(yearDir).filter(n => /^\d{2}$/.test(n)).sort().reverse().slice(0, 2)
        for (const month of months) {
          const monthDir = join(yearDir, month)
          if (!existsSync(monthDir)) continue
          const days = readdirSync(monthDir).filter(n => /^\d{2}$/.test(n)).sort().reverse().slice(0, 3)
          for (const day of days) {
            const dayDir = join(monthDir, day)
            if (!existsSync(dayDir)) continue
            const files = readdirSync(dayDir).filter(n => n.endsWith('.jsonl'))
            for (const file of files) {
              const fp = join(dayDir, file)
              try {
                const st = statSync(fp)
                if (st.size === 0) continue
                if (afterTimestamp && st.mtimeMs < afterTimestamp) continue
                if (!best || st.mtimeMs > best.mtime) {
                  best = { path: fp, mtime: st.mtimeMs }
                }
              } catch {}
            }
          }
        }
      }
    } catch {}
  }
  // 如果指定了 cwd，验证 session_meta 的 cwd 匹配
  if (best && cwd) {
    const match = readCodexSessionCwd(best.path)
    if (match && match.toLowerCase() !== cwd.replace(/[\\/]+$/, '').toLowerCase()) {
      // cwd 不匹配，不返回
      return null
    }
  }
  return best
}

// 读取 Codex JSONL 第一行的 session_meta.payload.cwd
function readCodexSessionCwd(filePath: string): string | null {
  try {
    const fd = require('fs').openSync(filePath, 'r')
    try {
      // 只读第一行（session_meta 通常在开头）
      const buf = Buffer.alloc(2048)
      const bytesRead = require('fs').readSync(fd, buf, 0, 2048, 0)
      const text = buf.toString('utf-8', 0, bytesRead)
      const firstLine = text.split('\n')[0]
      if (firstLine) {
        const obj = JSON.parse(firstLine)
        if (obj.type === 'session_meta' && obj.payload?.cwd) {
          return obj.payload.cwd.replace(/[\\/]+$/, '')
        }
      }
    } finally {
      require('fs').closeSync(fd)
    }
  } catch {}
  return null
}

function inferContextLimit(model: string | null, contextTokens: number): number {
  // 如果实测 token 超过 200K，必然是大窗口
  if (contextTokens > 200_000) return 1_000_000

  // Codex 类模型用自己报告的窗口（由 token_count 的 model_context_window 设置）
  // 如果 contextLimit 已被 Codex parser 设为非默认值，直接返回
  // (此函数只在 Claude 模式下覆盖 contextLimit)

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

// Codex JSONL 格式解析
function processCodexLine(line: string, state: ClaudeState) {
  let obj: any
  try {
    obj = JSON.parse(line)
  } catch {
    return
  }

  // session_meta → 提取 model 和 cwd
  if (obj.type === 'session_meta' && obj.payload) {
    if (obj.payload.model_provider) {
      state.model = obj.payload.model_provider
    }
  }

  // turn_context → 更精确的 model 名
  if (obj.type === 'turn_context' && obj.payload) {
    if (obj.payload.model) state.model = obj.payload.model
  }

  // event_msg: token_count → 用量数据
  if (obj.type === 'event_msg' && obj.payload?.type === 'token_count') {
    const info = obj.payload.info
    if (info) {
      const total = info.total_token_usage
      const last = info.last_token_usage
      if (total) {
        state.outputTokens = total.output_tokens || 0
        state.cacheReadTokens = total.cached_input_tokens || 0
      }
      if (last) {
        // last_token_usage = 当前请求的 context 大小
        state.contextTokens = (last.input_tokens || 0) + (last.cached_input_tokens || 0)
        state.inputTokens = last.input_tokens || 0
      }
      if (info.model_context_window) {
        state.contextLimit = info.model_context_window
      }
    }
    state.isWorking = false
  }

  // event_msg: task_started → 正在工作
  if (obj.type === 'event_msg' && obj.payload?.type === 'task_started') {
    state.isWorking = true
  }

  // event_msg: task_complete → 完成
  if (obj.type === 'event_msg' && obj.payload?.type === 'task_complete') {
    state.isWorking = false
    state.currentTool = null
  }

  // response_item: function_call → 工具调用
  if (obj.type === 'response_item' && obj.payload?.type === 'function_call') {
    state.currentTool = obj.payload.name || 'function_call'
    state.toolUseCount += 1
    state.isWorking = true
  }

  // response_item: function_call_output → 工具完成
  if (obj.type === 'response_item' && obj.payload?.type === 'function_call_output') {
    state.currentTool = null
  }

  // event_msg: user_message → 用户输入了新请求
  if (obj.type === 'event_msg' && obj.payload?.type === 'user_message') {
    state.isWorking = true
  }
}

// 判断 JSONL 文件是否是 Codex 格式（看文件路径或第一行）
function isCodexFormat(filePath: string): boolean {
  return filePath.includes('.codex')
}

/**
 * 从既有 jsonl 的尾部只提取「会话元信息」（模型名），
 * 刻意不碰任何 token 计数 —— 那些属于上一次会话，不应记到本 pane 头上。
 */
function seedMetaFromTail(filePath: string, state: ClaudeState): void {
  const fs = require('fs')
  let fd: number | null = null
  try {
    const st = fs.statSync(filePath)
    const readLen = Math.min(64 * 1024, st.size)
    if (readLen <= 0) return
    fd = fs.openSync(filePath, 'r')
    const buf = Buffer.alloc(readLen)
    fs.readSync(fd, buf, 0, readLen, st.size - readLen)
    const lines = buf.toString('utf-8').split('\n').filter(Boolean)
    // 从后往前找第一条带 model 的记录
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const obj = JSON.parse(lines[i])
        const model = obj?.message?.model || obj?.model
        if (model && typeof model === 'string') {
          state.model = model
          return
        }
      } catch {}
    }
  } catch {}
  finally {
    if (fd != null) { try { fs.closeSync(fd) } catch {} }
  }
}

function recordSnapshot(monitor: PaneMonitor) {
  if (monitor.state.contextTokens <= 0) return
  const lastSnap = monitor.usageHistory[monitor.usageHistory.length - 1]
  const shouldRecord = !lastSnap ||
    lastSnap.contextTokens !== monitor.state.contextTokens ||
    lastSnap.outputTokens !== monitor.state.outputTokens
  if (!shouldRecord) return
  monitor.usageHistory.push({
    timestamp: Date.now(),
    contextTokens: monitor.state.contextTokens,
    outputTokens: monitor.state.outputTokens,
    cacheReadTokens: monitor.state.cacheReadTokens,
    costUsd: monitor.state.hookCostUsd || null,
    toolName: monitor.state.currentTool,
  })
  if (monitor.usageHistory.length > 200) {
    monitor.usageHistory = monitor.usageHistory.slice(-200)
  }
}

function tickMonitor(monitor: PaneMonitor) {
  // 远端 monitor 的数据全部来自 OSC 回传，不读本地文件
  if (monitor.source === 'remote') return
  const now = Date.now()
  if (now - monitor.lastCheck < 500) return  // 节流 500ms
  monitor.lastCheck = now

  // 1. 如果还没锁定 jsonl，持续查找最新创建的文件（bind 之后创建的优先）
  //    当 cwd 为空时（工作区未绑定目录），扫描所有项目目录找最近活跃的会话
  if (!monitor.locked) {
    let found: string | null = null
    if (monitor.cwd) {
      // 先找 Claude，再找 Codex，取更新的
      const claudeFound = findLatestJsonl(monitor.cwd, monitor.bindTime)
      const codexFound = findLatestCodexJsonl(monitor.bindTime, monitor.cwd)
      if (claudeFound && codexFound) {
        const cSt = statSync(claudeFound)
        found = codexFound.mtime > cSt.mtimeMs ? codexFound.path : claudeFound
      } else {
        found = claudeFound || codexFound?.path || null
      }
    } else {
      // cwd 为空（工作区未绑定目录）时，原实现用 findLatestJsonlAny() 跨所有
      // 项目目录找最近修改的 jsonl —— 这会把别的项目的会话用量显示到本 pane 上，
      // 是「还没调用模型就有用量」的另一半原因。
      // 现在要求该文件在本 pane 绑定之后仍有活动，才认为它跟本 pane 有关。
      const any = findLatestJsonlAny()
      if (any) {
        try {
          const st = statSync(any)
          if (st.mtimeMs >= monitor.bindTime) found = any
        } catch {}
      }
    }
    if (found && found !== monitor.jsonlPath) {
      monitor.jsonlPath = found
      monitor.lastMtime = 0
      monitor.state = emptyState()
      monitor.countedRequestIds.clear()

      // 修复「还没调用模型就显示用量」：
      // 原实现把 filePos 置 0，会从文件开头重放整个历史会话，
      // 把上一次（甚至别的项目）的累计 token 全算进本 pane。
      // 现在只对「绑定后才创建的新会话」从头读；命中的是既有文件时，
      // 从当前末尾开始，只统计本次绑定之后真正新增的内容。
      let startPos = 0
      try {
        const st = statSync(found)
        const birth = st.birthtimeMs || st.mtimeMs
        const isFreshSession = birth >= monitor.bindTime
        startPos = isFreshSession ? 0 : st.size
        if (!isFreshSession) {
          // 沿用文件里已有的会话元信息（模型名等），但不继承任何用量计数
          try { seedMetaFromTail(found, monitor.state) } catch {}
        }
      } catch {}
      monitor.filePos = startPos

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
    try {
      const remaining = stat.size - monitor.filePos
      if (remaining > 0) {
        const buf = Buffer.alloc(remaining)
        require('fs').readSync(fd, buf, 0, remaining, monitor.filePos)
        const text = buf.toString('utf-8')
        const lines = text.split('\n').filter(Boolean)
        const useCodexParser = isCodexFormat(monitor.jsonlPath!)
        for (const line of lines) {
          if (useCodexParser) {
            processCodexLine(line, monitor.state)
          } else {
            processJsonlLine(line, monitor.state, monitor.countedRequestIds)
          }
        }
        monitor.filePos = stat.size
        // 文件有新内容写入，说明这确实是活跃的当前会话，锁定它
        if (!monitor.locked && lines.length > 0) {
          monitor.locked = true
        }
      }
    } finally {
      require('fs').closeSync(fd)
    }
  } catch {}

  // 4. 推断 context limit（仅 Claude 格式；Codex 自己报告 model_context_window）
  if (!isCodexFormat(monitor.jsonlPath || '')) {
    monitor.state.contextLimit = inferContextLimit(monitor.state.model, monitor.state.contextTokens)
  }

  // 5. 合并 hook 数据
  const hook = readHookData()
  if (hook && !isCodexFormat(monitor.jsonlPath || '')) {
    const hookCwd = (hook.cwd || '').replace(/\\\\/g, '\\')
    // hook 文件是全局共享的；没有明确 cwd 时不能把它合并到任意 pane。
    if (hookCwd && monitor.cwd && hookCwd.toLowerCase() === monitor.cwd.toLowerCase()) {
      if (hook.context_window_size) monitor.state.hookContextWindowSize = hook.context_window_size
      if (hook.used_percentage != null) monitor.state.hookUsedPercentage = hook.used_percentage
      if (hook.total_cost != null) monitor.state.hookCostUsd = hook.total_cost
      if (hook.total_input_tokens) monitor.state.contextTokens = hook.total_input_tokens
    }
  }

  // 6. 记录时序快照（每次有新数据写入时）
  recordSnapshot(monitor)
}

export function setupClaudeMonitorIPC() {
  ipcMain.handle('claude:bind', (_event, paneId: number, cwd: string) => {
    let m = monitors.get(paneId)
    // 同一 pane 之前是远端会话（用户退出 ssh 后在本地起了 agent）→ 丢弃远端 monitor，重建本地的
    if (m && m.source === 'remote') {
      if (Date.now() - m.lastIngest < REMOTE_BIND_GRACE_MS) return m.state
      monitors.delete(paneId)
      m = undefined
    }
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
        usageHistory: [],
        source: 'local',
        lastIngest: 0,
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
      m.usageHistory = []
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
    m.usageHistory = []
    tickMonitor(m)
    return m.state
  })

  // 获取用量历史（时序数据）
  ipcMain.handle('claude:usageHistory', (_event, paneId: number) => {
    const m = monitors.get(paneId)
    if (!m) return []
    return m.usageHistory
  })

  // 远端（SSH）会话：TerminalPane 从 OSC 777 收到的用量回传
  ipcMain.handle('claude:ingest', (_event, paneId: number, json: string) => {
    if (typeof paneId !== 'number') return
    const payload = parseRelayPayload(json)
    if (!payload) return
    let m = monitors.get(paneId)
    if (!m || m.source !== 'remote' || m.state.sessionId !== payload.sid) {
      m = {
        paneId,
        cwd: payload.cwd,
        jsonlPath: null,
        filePos: 0,
        lastMtime: 0,
        lastCheck: 0,
        bindTime: Date.now(),
        state: emptyState(),
        countedRequestIds: new Set(),
        locked: true,
        usageHistory: [],
        source: 'remote',
        lastIngest: 0,
      }
      monitors.set(paneId, m)
    }
    applyRelayPayload(m.state, payload)
    m.lastIngest = Date.now()
    if (payload.ctx) recordSnapshot(m)
  })

  // 悬浮球优先显示当前活跃 pane 的会话：主窗口在活跃 pane 变化时上报
  ipcMain.handle('claude:setActivePane', (_event, paneId: number) => {
    if (typeof paneId !== 'number') return
    activePaneId = paneId
    const ball = getFloatingBallWindow()
    if (ball && !ball.isDestroyed()) {
      try { ball.webContents.send('ball:activePane', paneId) } catch {}
    }
  })
  ipcMain.handle('claude:getActivePane', () => activePaneId)

  // 后台轮询：每秒推送状态变化给所有渲染进程
  let prevAnyWorking = false
  // B1：上一轮各 pane 状态快照，用于差分产生 done 事件
  const prevPaneSnapshot = new Map<number, { working: boolean; todoTotal: number; todoDone: number }>()

  const pollTimer = setInterval(() => {
    const states: Record<number, ClaudeState> = {}
    let anyWorking = false
    for (const [id, m] of monitors) {
      if (m.source === 'remote' && Date.now() - m.lastIngest > REMOTE_STALE_MS) {
        monitors.delete(id)
        continue
      }
      tickMonitor(m)
      states[id] = m.state
      const working = !!(m.state.isWorking || m.state.currentTool)
      // anyWorking 只用于"用户在终端里授权了 → 清审批角标"，远端会话与本地审批无关
      if (working && m.source !== 'remote') anyWorking = true

      // ─── B1：状态差分 → 桌宠事件 ───
      // 在既有轮询里做差分，避免为此重构 claudeMonitor 的导出结构
      const todos = m.state.todos || []
      const todoTotal = todos.length
      const todoDone = todos.filter(t => t.status === 'completed').length
      const prev = prevPaneSnapshot.get(id)
      if (prev && prev.working && !working) {
        // 由「工作中」变为「空闲」= 一轮执行结束
        const allDone = todoTotal > 0 && todoDone === todoTotal
        pushBallEvent({
          type: 'done',
          paneId: id,
          agent: m.state.model || undefined,
          title: allDone ? '任务全部完成' : '本轮执行结束',
          detail: todoTotal > 0 ? `${todoDone}/${todoTotal} todos` : undefined,
        })
      }
      prevPaneSnapshot.set(id, { working, todoTotal, todoDone })
    }
    // 清理已解绑 pane 的快照，防止 Map 无界增长
    for (const id of Array.from(prevPaneSnapshot.keys())) {
      if (!monitors.has(id)) prevPaneSnapshot.delete(id)
    }

    // 状态从"非工作"变为"工作" → 说明用户在终端授权了，清除悬浮球 badge
    if (anyWorking && !prevAnyWorking) {
      clearPendingApprovals()
    }
    prevAnyWorking = anyWorking

    BrowserWindow.getAllWindows().forEach(win => {
      if (!win.isDestroyed()) {
        try { win.webContents.send('claude:update', states) } catch {}
      }
    })
  }, 1000)

  // 退出时停止轮询
  app.on('before-quit', () => { clearInterval(pollTimer) })
}
