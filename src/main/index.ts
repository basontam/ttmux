// Electron 主进程 — 窗口管理 + PTY 进程池
import { app, BrowserWindow, ipcMain, shell, Notification, webContents, nativeImage } from 'electron'
import { join } from 'path'
import * as pty from 'node-pty'
import { saveSession, loadSession } from './session'
import { showToast } from './notify'
import { setupSmartPaste } from './smartPaste'
import { setupFileSystemIPC } from './filesystem'
import { setupConfigIPC, loadConfig } from './config'
import { startSocketServer, stopSocketServer, handleRendererResponse } from './socket'
import { setupSshIPC, cleanupSshConnections } from './ssh'
import { setupCustomCommandsIPC } from './customCommands'
import { setupClaudeTeamsIPC } from './claudeTeams'
import { createTray, destroyTray } from './tray'
import { setupClaudeMonitorIPC } from './claudeMonitor'
import { setupVaultIPC } from './vault'
import { setupUrlDetectorIPC } from './urlDetector'
import { buildAppMenu, loadRecent, addRecent, clearRecent } from './appMenu'
import { setupAutoUpdater } from './updater'
import { createFloatingBall, destroyFloatingBall } from './floatingBall'

// 退出标志 — 区分"关闭窗口到托盘"和"真正退出"
let isQuitting = false
app.on('before-quit', () => {
  isQuitting = true
  ptyProcesses.forEach(proc => proc.kill())
  ptyProcesses.clear()
  cleanupSshConnections()
  stopSocketServer()
  destroyFloatingBall()
  destroyTray()
})

// PTY 实例池
const ptyProcesses = new Map<number, pty.IPty>()
let nextPtyId = 1

function createWindow(): BrowserWindow {
  // 窗口图标：打包后从 extraResources，开发模式从项目 resources/
  const iconPath = app.isPackaged
    ? join(process.resourcesPath, 'icon-256.png')
    : join(__dirname, '../../resources/icon-256.png')
  let windowIcon: Electron.NativeImage | undefined
  try {
    const img = nativeImage.createFromPath(iconPath)
    if (!img.isEmpty()) windowIcon = img
  } catch {}

  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: '#ffffff',
    icon: windowIcon,
    show: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: true,
    },
  })

  // 开发模式用 vite dev server，生产模式加载打包文件
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // 开发模式打开 DevTools
  if (process.env.ELECTRON_RENDERER_URL) {
    win.webContents.openDevTools({ mode: 'bottom' })
  }

  win.once('ready-to-show', () => win.show())

  // 点击关闭按钮时隐藏到托盘，而非退出
  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault()
      win.hide()
    }
  })

  return win
}

// ─── Tab 补全：PATH 可执行文件扫描 ───

ipcMain.handle('completion:getCommands', async () => {
  const fs = require('fs')
  const path = require('path')
  const pathDirs = (process.env.PATH || '').split(path.delimiter)
  const exts = process.platform === 'win32'
    ? ['.exe', '.cmd', '.bat', '.ps1', '.com']
    : ['']
  const commands = new Set<string>()

  for (const dir of pathDirs) {
    if (!dir) continue
    let entries: string[] = []
    try { entries = fs.readdirSync(dir) } catch { continue }
    for (const entry of entries) {
      const lower = entry.toLowerCase()
      if (process.platform === 'win32') {
        if (exts.some(ext => lower.endsWith(ext))) {
          // 去掉扩展名
          const name = entry.replace(/\.(exe|cmd|bat|ps1|com)$/i, '')
          commands.add(name)
        }
      } else {
        // Unix: check if executable
        try {
          const stat = fs.statSync(path.join(dir, entry))
          if (stat.mode & 0o111) commands.add(entry)
        } catch {}
      }
    }
  }

  return Array.from(commands).sort()
})

// ─── 最近工作区 IPC ───

ipcMain.handle('recent:list', () => loadRecent())
ipcMain.handle('recent:add', (_e, folderPath: string) => {
  const list = addRecent(folderPath)
  buildAppMenu()
  return list
})
ipcMain.handle('recent:clear', () => {
  clearRecent()
  buildAppMenu()
  return []
})

// ─── PTY IPC 处理 ───

ipcMain.handle('pty:create', (_event, options: { cols: number; rows: number; cwd?: string }) => {
  const id = nextPtyId++
  const shellPath = getDefaultShell()
  const effectiveCwd = options.cwd || process.env.USERPROFILE || process.cwd()
  console.log(`[PTY] Creating PTY #${id}, shell: ${shellPath}, cols: ${options.cols}, rows: ${options.rows}, cwd: ${effectiveCwd}`)

  try {
    const proc = pty.spawn(shellPath, [], {
      name: 'xterm-256color',
      cols: options.cols || 120,
      rows: options.rows || 40,
      cwd: effectiveCwd,
      env: { ...process.env } as Record<string, string>,
    })

    ptyProcesses.set(id, proc)
    console.log(`[PTY] #${id} spawned, PID: ${proc.pid}`)

    proc.onData((data) => {
      BrowserWindow.getAllWindows().forEach(win => {
        win.webContents.send('pty:data', id, data)
      })
    })

    proc.onExit(({ exitCode }) => {
      console.log(`[PTY] #${id} exited with code ${exitCode}`)
      BrowserWindow.getAllWindows().forEach(win => {
        win.webContents.send('pty:exit', id, exitCode)
      })
      ptyProcesses.delete(id)
    })

    return { id, pid: proc.pid }
  } catch (err: any) {
    console.error(`[PTY] Failed to create:`, err.message)
    throw err
  }
})

ipcMain.handle('pty:write', (_event, id: number, data: string) => {
  const proc = ptyProcesses.get(id)
  if (proc) proc.write(data)
})

ipcMain.handle('pty:resize', (_event, id: number, cols: number, rows: number) => {
  const proc = ptyProcesses.get(id)
  if (proc) proc.resize(cols, rows)
})

ipcMain.handle('pty:kill', (_event, id: number) => {
  const proc = ptyProcesses.get(id)
  if (proc) {
    proc.kill()
    ptyProcesses.delete(id)
  }
})

// 检测 PTY 中是否有指定名称的子进程在运行（幂等恢复保护）
ipcMain.handle('pty:isProcessRunning', (_event, id: number, processName: string) => {
  const proc = ptyProcesses.get(id)
  if (!proc) return false
  try {
    // node-pty 暴露 pid，通过 tasklist/ps 检查子进程
    const pid = proc.pid
    if (process.platform === 'win32') {
      const { execSync } = require('child_process')
      const output = execSync(
        `wmic process where "ParentProcessId=${pid}" get Name /format:list`,
        { encoding: 'utf-8', timeout: 3000 }
      )
      return output.toLowerCase().includes(processName.toLowerCase())
    } else {
      const { execSync } = require('child_process')
      const output = execSync(
        `pgrep -P ${pid} -la`,
        { encoding: 'utf-8', timeout: 3000 }
      )
      return output.toLowerCase().includes(processName.toLowerCase())
    }
  } catch {
    return false
  }
})

// ─── 文件系统 + 智能粘贴 ───

setupFileSystemIPC()
setupSmartPaste()
setupConfigIPC()
setupSshIPC()
setupCustomCommandsIPC()
setupClaudeTeamsIPC()
setupClaudeMonitorIPC()
setupVaultIPC()
setupUrlDetectorIPC()

// ─── 自动更新检测（在 app.whenReady 后初始化）───

// 渲染进程响应 socket 请求
ipcMain.on('socket:response', (_event, id: number, result: any) => {
  handleRendererResponse(id, result)
})

// ─── 窗口控制 ───

ipcMain.handle('window:minimize', () => {
  BrowserWindow.getFocusedWindow()?.minimize()
})
ipcMain.handle('window:maximize', () => {
  const win = BrowserWindow.getFocusedWindow()
  if (win?.isMaximized()) win.unmaximize()
  else win?.maximize()
})
ipcMain.handle('window:close', () => {
  BrowserWindow.getFocusedWindow()?.close()
})

// ─── 通知 ───

ipcMain.handle('notify:toast', (_event, title: string, body: string) => {
  showToast(title, body)
})

// ─── 会话 ───

ipcMain.handle('session:save', (_event, data: any) => {
  saveSession(data)
})
ipcMain.handle('session:load', () => {
  return loadSession()
})

// ─── 应用生命周期 ───

app.whenReady().then(() => {
  const win = createWindow()

  // 构建应用菜单 (File / Edit / View / Window / Help)
  buildAppMenu()

  // ─── 自动更新检测 ───
  setupAutoUpdater(
    () => win,
    () => loadConfig().updateServerUrl || ''
  )

  // 全局拦截 webview 内的 window.open / target=_blank — 阻止 Electron 弹出独立窗口，
  // 改由渲染端 BrowserPane 监听 webview 的 'new-window' 事件，在当前面板内开新标签
  app.on('web-contents-created', (_e, contents) => {
    // 只处理 webview 类型的子 contents（BrowserPane 内嵌的浏览器）
    if (contents.getType() !== 'webview') return
    contents.setWindowOpenHandler(({ url }) => {
      // 把 URL 转发到宿主窗口，由 BrowserPane 新开标签
      try {
        const host = BrowserWindow.getAllWindows()[0]
        host?.webContents.send('browser:open-tab', url)
      } catch {}
      return { action: 'deny' }
    })
  })

  // 启动 Socket API 服务器（CLI 接入点）
  startSocketServer(() => BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0])

  // 创建系统托盘
  try {
    createTray(() => BrowserWindow.getAllWindows()[0])
  } catch (e: any) {
    console.warn('Tray creation failed:', e.message)
  }

  // 创建悬浮球
  try {
    createFloatingBall(() => BrowserWindow.getAllWindows()[0])
  } catch (e: any) {
    console.warn('FloatingBall creation failed:', e.message)
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // 不退出 — 窗口关闭只是隐藏到托盘
  // 真正退出由托盘 Quit 菜单触发 app.exit()
})

// ─── 工具函数 ───

function getDefaultShell(): string {
  if (process.platform === 'win32') {
    // 优先 pwsh，其次 powershell，最后 cmd
    const pwsh = process.env.PATH?.split(';')
      .map(dir => join(dir, 'pwsh.exe'))
      .find(p => {
        try { require('fs').accessSync(p); return true } catch { return false }
      })
    if (pwsh) return pwsh
    return process.env.COMSPEC || 'cmd.exe'
  }
  return process.env.SHELL || '/bin/bash'
}
