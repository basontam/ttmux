// 悬浮球主进程模块 — 创建/管理悬浮球窗口
import { BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'path'
import { createServer, Server, Socket } from 'net'
import { loadConfig, saveConfig } from './config'

const APPROVAL_PIPE = '\\\\.\\pipe\\ttmux-approval'

let floatingBallWin: BrowserWindow | null = null
let approvalServer: Server | null = null
// 待处理审批队列：{ id, tool, toolInput, timestamp, socket }
const pendingApprovals: Array<{ id: number; tool: string; toolInput: any; timestamp: number; socket: Socket }> = []
let nextApprovalId = 1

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
  let lastX = savedPos.x
  floatingBallWin.on('moved', () => {
    if (!floatingBallWin) return
    const [x, y] = floatingBallWin.getPosition()
    const dx = x - lastX
    lastX = x
    try { floatingBallWin.webContents.send('floatingBall:moved', dx) } catch {}
    const cfg = loadConfig()
    cfg.floatingBallPosition = { x, y }
    saveConfig(cfg)
  })

  floatingBallWin.on('closed', () => { floatingBallWin = null })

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

  // 隐藏悬浮球
  ipcMain.handle('floatingBall:hide', () => {
    if (!floatingBallWin || floatingBallWin.isDestroyed()) return
    floatingBallWin.hide()
  })

  // 窗口动态 resize：弹窗展开时扩大（向上+向左），关闭时缩回 64x64
  ipcMain.handle('floatingBall:resize', (_event, expanded: boolean) => {
    if (!floatingBallWin || floatingBallWin.isDestroyed()) return
    try {
      const bounds = floatingBallWin.getBounds()
      if (expanded) {
        // 弹窗在球左侧：向左扩展宽度，高度适配内容
        const newW = 340, newH = 140
        floatingBallWin.setBounds({
          x: bounds.x - (newW - bounds.width),
          y: bounds.y - (newH - 64) / 2,
          width: newW,
          height: newH,
        })
      } else {
        floatingBallWin.setBounds({
          x: bounds.x + (bounds.width - 64),
          y: bounds.y + (bounds.height - 64) / 2,
          width: 64,
          height: 64,
        })
      }
    } catch {}
  })

  // 复杂审批：用户点击"回到 App"，销毁 socket（hook 回退到终端原生 UI），聚焦主窗口，清除 badge
  ipcMain.handle('floatingBall:dismissToMain', (_event, approvalId: number) => {
    const idx = pendingApprovals.findIndex(a => a.id === approvalId)
    if (idx !== -1) {
      const approval = pendingApprovals[idx]
      pendingApprovals.splice(idx, 1)
      try { approval.socket.destroy() } catch {}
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
    // 通知悬浮球更新 badge 数量
    broadcastApprovalCount()
  })

  // 启动审批管道监听
  startApprovalPipe()

  return floatingBallWin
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
            })
          }
          broadcastApprovalCount()
        } catch {}
      }
    })
    socket.on('error', () => {})
    socket.on('end', () => {
      // 客户端断开 → 移除其未响应的审批
      const before = pendingApprovals.length
      for (let i = pendingApprovals.length - 1; i >= 0; i--) {
        if (pendingApprovals[i].socket === socket) pendingApprovals.splice(i, 1)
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
  // 关闭所有等待中的 socket
  for (const approval of pendingApprovals) {
    try { approval.socket.end() } catch {}
  }
  pendingApprovals.length = 0
  broadcastApprovalCount()
}

export function destroyFloatingBall() {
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
  if (floatingBallWin && !floatingBallWin.isDestroyed()) {
    floatingBallWin.close()
  }
  floatingBallWin = null
}
