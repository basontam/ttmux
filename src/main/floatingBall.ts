// 悬浮球主进程模块 — 创建/管理悬浮球窗口
import { BrowserWindow, ipcMain, screen, Menu } from 'electron'
import { join } from 'path'
import { createServer, Server, Socket } from 'net'
import { loadConfig, saveConfig } from './config'

const APPROVAL_PIPE = '\\\\.\\pipe\\ttmux-approval'

let floatingBallWin: BrowserWindow | null = null
let approvalServer: Server | null = null
// B3：位置落盘 debounce 计时器 + 强制 flush 钩子（供 destroy 时调用）
let posSaveTimer: NodeJS.Timeout | null = null
let flushBallPosition: (() => void) | null = null
/**
 * 展开前的球体锚点。面板展开时窗口要向左变大，收起时必须原样回到这个位置 ——
 * 若靠当前 bounds 反推，重复调用就会让球逐步漂移。
 */
let expandAnchor: { x: number; y: number } | null = null
/**
 * 用户主动隐藏的意图。
 *
 * pushBallEvent 会在收到 error/done 时把隐藏的球自动弹回（showInactive），
 * 但用户刚刚明确隐藏过就不该被打扰 —— 否则表现为"隐藏了又自己冒出来，
 * 根本藏不住"。所有隐藏入口（右键菜单 / 托盘 / IPC）都走 hideFloatingBall()
 * 置位，显示入口清位。
 */
let userHiddenBall = false
// 待处理审批队列：{ id, tool, toolInput, timestamp, socket }
const pendingApprovals: Array<{ id: number; tool: string; toolInput: any; timestamp: number; socket: Socket; paneId?: number; wsName?: string }> = []
let nextApprovalId = 1

// ─── B1：桌宠事件队列 ───
// 除审批外，还需要 error / done 这类"值得让球有反应"的事件。
// 审批走 pipe（有 socket 需回写），error/done 由 claudeMonitor 的轮询差分产生，
// 二者统一进这个队列，渲染端按优先级消费。
export type BallEventType = 'error' | 'done'

export interface BallEvent {
  id: number
  type: BallEventType
  paneId: number
  agent?: string
  title: string
  detail?: string
  timestamp: number
}

const ballEvents: BallEvent[] = []
let nextBallEventId = 1
const MAX_BALL_EVENTS = 20

/** 供 claudeMonitor 等模块推送非审批类事件 */
export function pushBallEvent(evt: Omit<BallEvent, 'id' | 'timestamp'>): void {
  if (!floatingBallWin || floatingBallWin.isDestroyed()) return
  // 免打扰生效时不推送 error/done 气泡 —— 这类事件纯提示性，
  // 不像审批那样需要用户响应，静音期直接丢掉比攒着更符合预期。
  if (readBallSettings().dndActiveNow) return

  const full: BallEvent = { ...evt, id: nextBallEventId++, timestamp: Date.now() }
  // 同一 pane 的同类型事件只保留最新一条，避免刷屏
  const dupIdx = ballEvents.findIndex(e => e.paneId === full.paneId && e.type === full.type)
  if (dupIdx !== -1) ballEvents.splice(dupIdx, 1)
  ballEvents.push(full)
  if (ballEvents.length > MAX_BALL_EVENTS) ballEvents.shift()
  // 悬浮球被隐藏时收到消息 → 自动显示，否则提示等于石沉大海。
  // 但用户主动隐藏过（userHiddenBall）就尊重意图，不弹回。
  try { if (!userHiddenBall && !floatingBallWin.isVisible()) floatingBallWin.showInactive() } catch {}
  try { floatingBallWin.webContents.send('ball:events', ballEvents.slice()) } catch {}
}

function broadcastBallEvents(): void {
  if (!floatingBallWin || floatingBallWin.isDestroyed()) return
  try { floatingBallWin.webContents.send('ball:events', ballEvents.slice()) } catch {}
}

/** 隐藏悬浮球（用户主动行为）。置 userHiddenBall，期间提示性事件不再自动弹回。 */
export function hideFloatingBall(): void {
  userHiddenBall = true
  if (floatingBallWin && !floatingBallWin.isDestroyed()) {
    try { floatingBallWin.hide() } catch {}
  }
}

/** 显示悬浮球（用户主动行为），清除隐藏意图。showInactive 不抢当前焦点。 */
export function showFloatingBall(): void {
  userHiddenBall = false
  if (floatingBallWin && !floatingBallWin.isDestroyed()) {
    try { floatingBallWin.showInactive() } catch {}
  }
}

export function createFloatingBall(getMainWindow: () => BrowserWindow | null) {
  if (floatingBallWin) return floatingBallWin

  // 读取保存的位置
  const cfg = loadConfig()
  const display = screen.getPrimaryDisplay()
  const defaultX = display.bounds.width - 80
  const defaultY = display.bounds.height - 200
  const savedPos = cfg.floatingBallPosition || { x: defaultX, y: defaultY }

  // 窗口默认 64x64（球大小），有弹窗时由 renderer 请求 resize
  floatingBallWin = new BrowserWindow({
    width: 64,
    height: 64,
    x: savedPos.x,
    y: savedPos.y,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: join(__dirname, '../preload/floatingBall.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  })

  // 加载悬浮球页面
  if (process.env.ELECTRON_RENDERER_URL) {
    floatingBallWin.loadURL(`${process.env.ELECTRON_RENDERER_URL}/floatingBall.html`)
  } else {
    floatingBallWin.loadFile(join(__dirname, '../renderer/floatingBall.html'))
  }

  // 拖拽结束后保存位置 + 发送移动事件到 renderer（驱动液面晃动）
  // B3：Windows 拖动中 'moved' 会高频连发，原实现每次都同步 loadConfig+saveConfig，
  // 造成主进程同步 I/O 抖动。改为：移动事件照常实时下发（动画需要），
  // 但落盘 debounce 400ms，并在窗口关闭/退出时强制 flush。
  let lastX = savedPos.x
  let pendingPos: { x: number; y: number } | null = null

  const flushPosition = () => {
    if (posSaveTimer) { clearTimeout(posSaveTimer); posSaveTimer = null }
    if (!pendingPos) return
    try {
      const cfg = loadConfig()
      cfg.floatingBallPosition = pendingPos
      saveConfig(cfg)
    } catch (e) {
      console.warn('[FloatingBall] failed to persist position:', e)
    }
    pendingPos = null
  }
  flushBallPosition = flushPosition

  floatingBallWin.on('moved', () => {
    if (!floatingBallWin) return
    const [x, y] = floatingBallWin.getPosition()
    const dx = x - lastX
    lastX = x
    // 用户拖动过 → 旧锚点失效，否则面板收起时球会跳回拖动前的位置
    expandAnchor = null
    // 动画信号必须实时，不做节流
    try { floatingBallWin.webContents.send('floatingBall:moved', dx) } catch {}
    // 落盘延后：停止拖动 400ms 后只写一次
    pendingPos = { x, y }
    if (posSaveTimer) clearTimeout(posSaveTimer)
    posSaveTimer = setTimeout(flushPosition, 400)
  })

  floatingBallWin.on('closed', () => {
    flushPosition()   // 防止最后一次移动丢失
    floatingBallWin = null
  })

  // ─── IPC ───

  // 点击悬浮球 → 聚焦主窗口
  ipcMain.handle('floatingBall:focusMain', () => {
    if (!floatingBallWin || floatingBallWin.isDestroyed()) return
    const main = getMainWindow()
    if (main) {
      if (main.isMinimized()) main.restore()
      main.show()
      main.focus()
    }
  })

  // 隐藏悬浮球（渲染端右键菜单外的 IPC 入口，如设置面板）
  ipcMain.handle('floatingBall:hide', () => {
    hideFloatingBall()
  })

  // 窗口动态 resize：弹窗展开时扩大（向上+向左），关闭时缩回球体尺寸。
  //
  // 重写要点（原实现有三个缺陷）：
  //  1) 尺寸写死 340x140 —— 事件气泡、会话面板、审批卡内容高度差别很大，
  //     统一高度会导致气泡被裁掉或留大片空白；
  //  2) 收起时用 `bounds.width - 64` 反推位置，一旦重复调用或与渲染端状态不同步，
  //     球就会一路往右漂；
  //  3) 完全没考虑 ballSize（96/128 档位），大球模式下收起会把球压成 64。
  // 现在改为：记住球心锚点，按传入的目标尺寸重新摆放，收起时无条件回到锚点。
  ipcMain.handle('floatingBall:resize', (_event, expanded: boolean, size?: { w: number; h: number }) => {
    if (!floatingBallWin || floatingBallWin.isDestroyed()) return
    try {
      const ballPx = readBallSettings().size || 64
      const b = floatingBallWin.getBounds()

      // 锚点 = 球体自身的位置（始终在窗口右侧居中）
      if (!expandAnchor) {
        expandAnchor = { x: b.x + b.width - ballPx, y: b.y + Math.round((b.height - ballPx) / 2) }
      }

      if (expanded) {
        const newW = Math.max(ballPx, size?.w ?? 340)
        const newH = Math.max(ballPx, size?.h ?? 140)
        const display = screen.getDisplayNearestPoint({ x: expandAnchor.x, y: expandAnchor.y })
        const wa = display.workArea
        // 面板挂在球左侧：窗口向左扩展，球保持原位
        let x = expandAnchor.x + ballPx - newW
        let y = expandAnchor.y + Math.round((ballPx - newH) / 2)
        // 贴边保护：不要把面板推到屏幕外（否则内容被裁掉，用户以为功能坏了）
        x = Math.max(wa.x, Math.min(x, wa.x + wa.width - newW))
        y = Math.max(wa.y, Math.min(y, wa.y + wa.height - newH))
        floatingBallWin.setBounds({ x, y, width: newW, height: newH })
      } else {
        floatingBallWin.setBounds({
          x: expandAnchor.x, y: expandAnchor.y, width: ballPx, height: ballPx,
        })
        expandAnchor = null
      }
    } catch (e) {
      console.warn('[FloatingBall] resize failed:', e)
    }
  })

  // 复杂审批：用户点击"回到 App"，向 hook 发送 allow 让 Claude Code 继续在终端展示问题，聚焦主窗口，清除 badge
  ipcMain.handle('floatingBall:dismissToMain', (_event, approvalId: number) => {
    const idx = pendingApprovals.findIndex(a => a.id === approvalId)
    if (idx !== -1) {
      const approval = pendingApprovals[idx]
      pendingApprovals.splice(idx, 1)
      try { approval.socket.write(JSON.stringify({ decision: 'allow' })); approval.socket.end() } catch {}
      broadcastApprovalCount()
    }
    const main = getMainWindow()
    if (main) {
      if (main.isMinimized()) main.restore()
      main.show()
      main.focus()
    }
  })

  // 审批响应：用户在弹窗中 allow/deny/always_allow
  ipcMain.handle('floatingBall:approvalResponse', (_event, approvalId: number, response: string) => {
    const idx = pendingApprovals.findIndex(a => a.id === approvalId)
    if (idx === -1) return
    const approval = pendingApprovals[idx]
    pendingApprovals.splice(idx, 1)
    // 回写给 hook 客户端 — 格式与 claude-island 一致: {"decision":"allow","reason":...}
    // 如果 socket 为 null（终端检测的 Codex 审批），跳过 socket 写入
    if (approval.socket) {
      try {
        let decision: string
        let reason: string | null = null
        if (response === 'allow' || response === 'always_allow') {
          decision = 'allow'
        } else if (response === 'deny') {
          decision = 'deny'
        } else {
          // 自定义输入：视为 allow + 附带 reason
          decision = 'allow'
          reason = response
        }
        const resp = JSON.stringify({ decision, reason })
        approval.socket.write(resp)
        approval.socket.end()
      } catch {}
    }
    // 通知悬浮球更新 badge 数量
    broadcastApprovalCount()
  })

  // 通用 Agent 审批通知（来自终端检测，如 Codex 权限请求）
  // 不走 pipe 协议，仅显示 badge + "回到 App" 按钮
  ipcMain.handle('floatingBall:agentNeedsAttention', (_event, info: { agent: string; tool: string; message: string }) => {
    if (!floatingBallWin || floatingBallWin.isDestroyed()) return
    const approval = {
      id: nextApprovalId++,
      tool: info.tool || info.agent,
      toolInput: { message: info.message },
      hookEvent: 'TerminalApproval',
      timestamp: Date.now(),
      socket: null as any,  // 无 socket — 不支持远程响应
    }
    pendingApprovals.push(approval)
    floatingBallWin.webContents.send('approval:new', {
      id: approval.id,
      tool: `[${info.agent}] ${info.tool}`,
      toolInput: { message: info.message },
      hookEvent: 'TerminalApproval',
      timestamp: approval.timestamp,
      silent: readBallSettings().dndActiveNow,
    })
    broadcastApprovalCount()
  })

  // B1：渲染端处理完某个事件后回执，主进程出队
  ipcMain.handle('ball:resolveEvent', (_event, eventId: number) => {
    const idx = ballEvents.findIndex(e => e.id === eventId)
    if (idx !== -1) {
      ballEvents.splice(idx, 1)
      broadcastBallEvents()
    }
  })

  // B1：清空所有非审批事件（用户点掉气泡）
  ipcMain.handle('ball:clearEvents', () => {
    if (ballEvents.length === 0) return
    ballEvents.length = 0
    broadcastBallEvents()
  })

  // B5：点击迷你面板中的会话 → 聚焦主窗并切到对应 pane
  ipcMain.handle('ball:focusPane', (_event, paneId: number) => {
    const main = getMainWindow()
    if (!main) return
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
    try { main.webContents.send('ttmux:focus-pane', paneId) } catch {}
  })

  // V6-1：渲染端 Trigger 引擎命中 → 产生桌宠事件。
  // 这补上了 B1 遗留的缺口：此前 error 事件类型只有定义和消费方，
  // 没有任何生产者，导致状态机的 alert 态永远不会触发。
  ipcMain.handle('ball:reportTrigger', (_event, info: {
    paneId: number; action: 'error' | 'done' | 'notify'; ruleName: string; line: string
  }) => {
    if (!info || typeof info.paneId !== 'number') return
    if (info.action === 'notify') return   // notify 类只做系统通知，不惊动桌宠
    pushBallEvent({
      type: info.action === 'error' ? 'error' : 'done',
      paneId: info.paneId,
      title: info.ruleName || (info.action === 'error' ? '检测到错误' : '任务完成'),
      detail: (info.line || '').slice(0, 100),
    })
  })

  // ─── B4：设置读写 / 免打扰 / 鼠标穿透 / 右键菜单 ───

  ipcMain.handle('ball:getSettings', () => readBallSettings())

  ipcMain.handle('ball:setSetting', (_event, key: string, value: any) => {
    const allowed = ['ballDoNotDisturb', 'ballDndStart', 'ballDndEnd', 'ballClickThrough', 'ballSize']
    if (!allowed.includes(key)) return readBallSettings()
    try {
      const cfg = loadConfig()
      ;(cfg as any)[key] = value
      saveConfig(cfg)
    } catch (e) {
      console.warn('[FloatingBall] failed to save setting:', e)
    }
    if (key === 'ballClickThrough') applyClickThrough(!!value)
    if (key === 'ballSize') applyBallSize(Number(value) || 64)
    const next = readBallSettings()
    try { floatingBallWin?.webContents.send('ball:settings', next) } catch {}
    return next
  })

  ipcMain.handle('ball:showMenu', () => {
    if (!floatingBallWin || floatingBallWin.isDestroyed()) return
    const s = readBallSettings()
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: '打开主窗口',
        click: () => {
          const main = getMainWindow()
          if (main) { if (main.isMinimized()) main.restore(); main.show(); main.focus() }
        },
      },
      { type: 'separator' },
      {
        label: '免打扰（只显示角标，不弹审批卡）',
        type: 'checkbox',
        checked: !!s.doNotDisturb,
        click: (item) => {
          const cfg = loadConfig()
          cfg.ballDoNotDisturb = item.checked
          saveConfig(cfg)
          try { floatingBallWin?.webContents.send('ball:settings', readBallSettings()) } catch {}
        },
      },
      {
        label: '鼠标穿透（不遮挡下层窗口）',
        type: 'checkbox',
        checked: !!s.clickThrough,
        click: (item) => {
          const cfg = loadConfig()
          cfg.ballClickThrough = item.checked
          saveConfig(cfg)
          applyClickThrough(item.checked)
          try { floatingBallWin?.webContents.send('ball:settings', readBallSettings()) } catch {}
        },
      },
      {
        label: '球体大小',
        submenu: ([64, 96, 128] as const).map(size => ({
          label: `${size} px`,
          type: 'radio' as const,
          checked: s.size === size,
          click: () => {
            const cfg = loadConfig()
            cfg.ballSize = size
            saveConfig(cfg)
            applyBallSize(size)
            try { floatingBallWin?.webContents.send('ball:settings', readBallSettings()) } catch {}
          },
        })),
      },
      { type: 'separator' },
      {
        label: '隐藏悬浮球',
        click: () => hideFloatingBall(),
      },
    ]
    Menu.buildFromTemplate(template).popup({ window: floatingBallWin })
  })

  // 启动时应用一次已保存的穿透/尺寸设置
  const initSettings = readBallSettings()
  if (initSettings.clickThrough) applyClickThrough(true)
  if (initSettings.size && initSettings.size !== 64) applyBallSize(initSettings.size)

  // 启动审批管道监听
  startApprovalPipe()

  return floatingBallWin
}

// ─── B4 辅助函数 ───

export interface BallSettings {
  doNotDisturb: boolean
  dndStart?: string
  dndEnd?: string
  clickThrough: boolean
  size: 64 | 96 | 128
  /** 当前是否处于免打扰生效状态（已结合时段计算） */
  dndActiveNow: boolean
}

function readBallSettings(): BallSettings {
  let cfg: any = {}
  try { cfg = loadConfig() } catch {}
  const doNotDisturb = !!cfg.ballDoNotDisturb
  return {
    doNotDisturb,
    dndStart: cfg.ballDndStart,
    dndEnd: cfg.ballDndEnd,
    clickThrough: !!cfg.ballClickThrough,
    size: (cfg.ballSize as 64 | 96 | 128) || 64,
    dndActiveNow: doNotDisturb && isWithinDndWindow(cfg.ballDndStart, cfg.ballDndEnd),
  }
}

/**
 * 判断当前时间是否落在免打扰时段内。
 * 起止都为空 → 视为全天生效（用户只是打开了总开关）。
 * 支持跨午夜区间（如 22:00 → 07:00）。
 */
function isWithinDndWindow(start?: string, end?: string): boolean {
  if (!start || !end) return true
  const toMinutes = (s: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim())
    if (!m) return null
    const h = Number(m[1]), min = Number(m[2])
    if (h > 23 || min > 59) return null
    return h * 60 + min
  }
  const s = toMinutes(start), e = toMinutes(end)
  if (s == null || e == null) return true
  const now = new Date()
  const cur = now.getHours() * 60 + now.getMinutes()
  if (s === e) return true
  return s < e ? (cur >= s && cur < e) : (cur >= s || cur < e)
}

function applyClickThrough(on: boolean): void {
  if (!floatingBallWin || floatingBallWin.isDestroyed()) return
  try {
    // forward:true 让窗口仍能收到 mousemove（用于 hover 效果），但点击穿透到下层
    floatingBallWin.setIgnoreMouseEvents(on, { forward: true })
  } catch (e) {
    console.warn('[FloatingBall] setIgnoreMouseEvents failed:', e)
  }
}

function applyBallSize(size: number): void {
  if (!floatingBallWin || floatingBallWin.isDestroyed()) return
  try {
    const b = floatingBallWin.getBounds()
    // 只在收起状态调整尺寸；展开中的审批卡由 resize IPC 管理
    if (b.width <= 128 && b.height <= 128) {
      floatingBallWin.setBounds({ x: b.x, y: b.y, width: size, height: size })
    }
    floatingBallWin.webContents.send('ball:size', size)
  } catch {}
}

/**
 * B4：主窗设置面板保存后调用 —— 把 config 里的悬浮球设置立即应用到窗口，
 * 并把最新设置推给悬浮球渲染端（否则免打扰/穿透要重启才生效）。
 */
export function applyBallSettingsFromConfig(): void {
  if (!floatingBallWin || floatingBallWin.isDestroyed()) return
  const s = readBallSettings()
  applyClickThrough(s.clickThrough)
  applyBallSize(s.size)
  try { floatingBallWin.webContents.send('ball:settings', s) } catch {}
}

function startApprovalPipe() {
  if (approvalServer) return
  approvalServer = createServer((socket: Socket) => {
    let buffer = ''
    socket.on('data', (data) => {
      buffer += data.toString('utf-8')
      let idx: number
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (!line) continue
        try {
          const req = JSON.parse(line)
          const approval = {
            id: nextApprovalId++,
            tool: req.tool || 'unknown',
            toolInput: req.toolInput || req.input || {},
            hookEvent: req.hookEventName || 'PermissionRequest',
            timestamp: Date.now(),
            socket,
          }
          pendingApprovals.push(approval)
          // 转发到悬浮球 renderer
          if (floatingBallWin && !floatingBallWin.isDestroyed()) {
            floatingBallWin.webContents.send('approval:new', {
              id: approval.id,
              tool: approval.tool,
              toolInput: approval.toolInput,
              hookEvent: approval.hookEvent,
              timestamp: approval.timestamp,
              // B4：免打扰生效时渲染端只涨角标、不自动弹卡
              silent: readBallSettings().dndActiveNow,
            })
          }
          broadcastApprovalCount()
        } catch {}
      }
    })
    socket.on('error', () => {})
    socket.on('end', () => {
      // 客户端断开 → 移除其未响应的审批（仅 socket 类型）
      const before = pendingApprovals.length
      for (let i = pendingApprovals.length - 1; i >= 0; i--) {
        if (pendingApprovals[i].socket && pendingApprovals[i].socket === socket) pendingApprovals.splice(i, 1)
      }
      if (pendingApprovals.length !== before) broadcastApprovalCount()
    })
  })
  approvalServer.listen(APPROVAL_PIPE, () => {})
  approvalServer.on('error', () => {})
}

function broadcastApprovalCount() {
  if (floatingBallWin && !floatingBallWin.isDestroyed()) {
    floatingBallWin.webContents.send('approval:count', pendingApprovals.length)
  }
}

export function getFloatingBallWindow(): BrowserWindow | null {
  return floatingBallWin
}

// 外部调用：清除所有 pending approvals（用户在终端内直接授权后调用）
export function clearPendingApprovals() {
  if (pendingApprovals.length === 0) return
  // 关闭所有等待中的 socket（终端检测的无 socket，跳过）
  for (const approval of pendingApprovals) {
    if (approval.socket) {
      try { approval.socket.end() } catch {}
    }
  }
  pendingApprovals.length = 0
  broadcastApprovalCount()
}

export function destroyFloatingBall() {
  // B3：退出前把未落盘的位置写掉，否则最后一次拖动会丢
  try { flushBallPosition?.() } catch {}
  flushBallPosition = null
  if (posSaveTimer) { clearTimeout(posSaveTimer); posSaveTimer = null }
  if (approvalServer) {
    approvalServer.close()
    approvalServer = null
  }
  // 先移除 IPC handlers 防止退出时 renderer 还在调用
  ipcMain.removeHandler('floatingBall:focusMain')
  ipcMain.removeHandler('floatingBall:hide')
  ipcMain.removeHandler('floatingBall:resize')
  ipcMain.removeHandler('floatingBall:dismissToMain')
  ipcMain.removeHandler('floatingBall:approvalResponse')
  ipcMain.removeHandler('floatingBall:agentNeedsAttention')
  // B1/B5 新增的 handler 同样要摘掉，否则重建悬浮球时会重复注册报错
  ipcMain.removeHandler('ball:resolveEvent')
  ipcMain.removeHandler('ball:clearEvents')
  ipcMain.removeHandler('ball:focusPane')
  ipcMain.removeHandler('ball:reportTrigger')
  ipcMain.removeHandler('ball:getSettings')
  ipcMain.removeHandler('ball:setSetting')
  ipcMain.removeHandler('ball:showMenu')
  ballEvents.length = 0
  if (floatingBallWin && !floatingBallWin.isDestroyed()) {
    floatingBallWin.close()
  }
  floatingBallWin = null
}
