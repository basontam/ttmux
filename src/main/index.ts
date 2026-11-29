// Electron 主进程 — 窗口管理 + PTY 进程池
import { app, BrowserWindow, ipcMain, shell, Notification, webContents, nativeImage, dialog, powerMonitor } from 'electron'
import { requestSessionFlush } from './sessionFlush'
import { promises as rawFs } from 'original-fs'
import { offerFirstRunInstall } from './firstRunInstall'
import { findOwnedLocalTask } from './localTask'
import { homedir } from 'os'
import { join } from 'path'
import * as pty from 'node-pty'
import { RemoteAttach, probe, sshExecutable } from './remoteAttach'
import { discoverDirectory, setupRemoteFiles } from './remoteFiles'
import { directoryReporter, managedDirectoryReporter, FileDirectories, manualOrigin, type FileOrigin } from './fileDiscovery'
import { binding, type RemoteBinding } from '../shared/remoteWorkspace'
import { saveSession, loadSession, setupSessionBufferIPC } from './session'
import { showToast } from './notify'
import { setupSmartPaste } from './smartPaste'
import { setupFileSystemIPC, refreshAllowedRoots } from './filesystem'
import { setupConfigIPC, loadConfig } from './config'
import { startSocketServer, stopSocketServer, handleRendererResponse } from './socket'
import { setupCustomCommandsIPC } from './customCommands'
import { setupClaudeTeamsIPC } from './claudeTeams'
import { createTray, destroyTray } from './tray'
import { setupClaudeMonitorIPC } from './claudeMonitor'
import { setupVaultIPC } from './vault'
import { setupUrlDetectorIPC } from './urlDetector'
import { buildAppMenu, loadRecent, addRecent, clearRecent } from './appMenu'
import { setupAutoUpdater, stopAutoUpdater } from './updater'
import { createFloatingBall, destroyFloatingBall, getFloatingBallWindow } from './floatingBall'
import { setupQuakeHotkey, teardownQuakeHotkey } from './hotkey'
import { mlog, logRendererFailure } from './log'
import { buildInstallCommand } from './usageRelay'
import relaySource from '../../resources/remote/ttmux-relay.py?raw'
import { type ProcessRecord, isProcessRecordMatch, isAgentProcessRecord, isAgentPgrepLine, isRemoteLauncherRecord, isRemoteLauncherPgrepLine } from './agentProcess'

// 退出标志 — 区分"关闭窗口到托盘"和"真正退出"
let isQuitting = false
let savingBeforeQuit = false
let installInFlight: Promise<void> | undefined
app.on('before-quit', event => {
  if (isQuitting) return
  const win = getMainWindowSafe()
  if (!win) { isQuitting = true; return }
  event.preventDefault()
  if (savingBeforeQuit) return
  savingBeforeQuit = true
  void (async () => {
    try {
      await installInFlight
      await requestSessionFlush(win.webContents)
    } catch (error) {
      console.error('[Session] 退出前保存失败:', error)
      const result = await dialog.showMessageBox({
        type: 'warning', title: '会话尚未保存',
        message: '未能确认会话和终端输出已保存。直接退出可能丢失最近的内容。',
        buttons: ['取消退出', '仍然退出'], defaultId: 0, cancelId: 0,
      })
      if (result.response !== 1) return
    } finally {
      savingBeforeQuit = false
    }
    isQuitting = true
    app.quit()
  })()
})
app.on('will-quit', () => {
  isQuitting = true
  ptyProcesses.forEach(proc => { try { proc.kill() } catch {} })
  ptyProcesses.clear()
  for (const client of remotes.values()) client.close()
  remotes.clear()
  stopSocketServer()
  // T8：updater.ts 导出了 stopAutoUpdater 但从未被调用，
  // 4 小时轮询的 interval 在退出流程中不会被清理
  stopAutoUpdater()
  // V6-3：注销全局热键，否则残留注册会影响下次启动
  teardownQuakeHotkey()
  destroyFloatingBall()
  destroyTray()
})

// PTY 实例池
const ptyProcesses = new Map<number, pty.IPty>()
let nextPtyId = 1
const remotes = new Map<number, RemoteAttach>()
const directories = new FileDirectories(discoverDirectory)
const directoryHints = new Map<number, {key: string; path: string}>()
function forgetDirectory(id: number) { directories.forget(id); directoryHints.delete(id) }
async function fileOrigin(id: number): Promise<FileOrigin | undefined> {
  const managed = remotes.get(id)
  if (managed) return managed.status.phase === 'connected'
    ? { ...managed.target, session: managed.connectedSession ?? managed.target.session, key: 'tmux:' + id + ':' + managed.target.identity } : undefined
  const shell = ptyProcesses.get(id)
  if (!shell || process.platform !== 'win32') return
  const records = await readWindowsProcesses()
  if (shell === ptyProcesses.get(id)) return manualOrigin(shell.pid, records)
}
async function locateDirectory(id: number) {
  const origin = await fileOrigin(id), hint = directoryHints.get(id)
  if (!origin || hint?.key !== origin.key) directoryHints.delete(id)
  return directories.locate(id, origin, origin && hint?.key === origin.key ? hint.path : undefined)
}
function requireWorkspaceWindow(e:Electron.IpcMainInvokeEvent) {
  if (e.sender !== getMainWindowSafe()?.webContents || e.senderFrame !== e.sender.mainFrame) throw Error('非工作区窗口')
}

let windowsProcessSnapshot: ProcessRecord[] = []
let windowsProcessSnapshotAt = 0
let windowsProcessSnapshotPromise: Promise<ProcessRecord[]> | null = null
const WINDOWS_PROCESS_CACHE_MS = 1500

function runProcessCommand(file: string, args: string[], timeout: number): Promise<string> {
  const { execFile } = require('child_process')
  return new Promise(resolve => {
    execFile(file, args, {
      encoding: 'utf-8',
      maxBuffer: 8 * 1024 * 1024,
      timeout,
      windowsHide: true,
    }, (error: any, stdout: string) => {
      resolve(error ? '' : String(stdout || ''))
    })
  })
}

function readWindowsProcesses(): Promise<ProcessRecord[]> {
  const now = Date.now()
  if (now - windowsProcessSnapshotAt < WINDOWS_PROCESS_CACHE_MS) {
    return Promise.resolve(windowsProcessSnapshot)
  }
  if (windowsProcessSnapshotPromise) return windowsProcessSnapshotPromise

  windowsProcessSnapshotPromise = runProcessCommand('powershell', [
    '-NoProfile', '-NonInteractive', '-Command',
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,CreationDate | ConvertTo-Json -Compress',
  ], 5000).then(output => {
    try {
      const parsed = JSON.parse(output.replace(/^\uFEFF/, '').trim())
      windowsProcessSnapshot = !parsed ? [] : (Array.isArray(parsed) ? parsed : [parsed])
    } catch {
      windowsProcessSnapshot = []
    }
    windowsProcessSnapshotAt = Date.now()
    return windowsProcessSnapshot
  }).finally(() => {
    windowsProcessSnapshotPromise = null
  })
  return windowsProcessSnapshotPromise
}

async function hasWindowsDescendant(rootPid: number, predicate: (record: ProcessRecord) => boolean): Promise<boolean> {
  const processes = await readWindowsProcesses()
  const children = new Map<number, ProcessRecord[]>()
  for (const record of processes) {
    const parentId = Number(record.ParentProcessId)
    if (!Number.isFinite(parentId)) continue
    const list = children.get(parentId) || []
    list.push(record)
    children.set(parentId, list)
  }

  const queue = [rootPid]
  const visited = new Set<number>()
  while (queue.length > 0) {
    const parentId = queue.shift()!
    if (visited.has(parentId)) continue
    visited.add(parentId)
    for (const child of children.get(parentId) || []) {
      const childId = Number(child.ProcessId)
      if (predicate(child)) return true
      if (Number.isFinite(childId) && !visited.has(childId)) queue.push(childId)
    }
  }
  return false
}

async function hasDescendantProcess(rootPid: number, processName: string): Promise<boolean> {
  if (process.platform === 'win32') {
    return await hasWindowsDescendant(rootPid, record => isProcessRecordMatch(record, processName))
  }
  const output = await runProcessCommand('pgrep', ['-P', String(rootPid), '-la'], 3000)
  return output.toLowerCase().includes(processName.toLowerCase())
}

async function hasAgentDescendant(rootPid: number): Promise<boolean> {
  if (process.platform === 'win32') {
    return await hasWindowsDescendant(rootPid, isAgentProcessRecord)
  }
  const output = await runProcessCommand('pgrep', ['-P', String(rootPid), '-la'], 3000)
  return output.split('\n').some(isAgentPgrepLine)
}

/**
 * 主窗口的明确引用。
 *
 * 原先各处都用 `BrowserWindow.getAllWindows()[0]` 拿主窗，但那是按创建顺序的
 * 第一个窗口 —— 悬浮球同样是 BrowserWindow，一旦顺序变化（主窗重建、悬浮球先
 * 就绪等），托盘点击/全局热键就会作用到悬浮球上，表现为"点托盘没反应"。
 */
let mainWindow: BrowserWindow | null = null

/** 返回可用的主窗；已销毁或从未创建时返回 null */
export function getMainWindowSafe(): BrowserWindow | null {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow
  // 兜底：从现有窗口里挑一个不是悬浮球的
  const fb = getFloatingBallWindow()
  const candidate = BrowserWindow.getAllWindows().find(w =>
    !w.isDestroyed() && w !== fb
  )
  mainWindow = candidate || null
  return mainWindow
}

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
    // 首帧绘制完成后再显示，避免启动期间先弹出纯白窗口。
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: true,
    },
  })

  win.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (isMainFrame) logRendererFailure(`页面加载失败 code=${code} ${description} url=${url}`)
  })
  const releaseRemotes = () => {
    directories.clear()
    directoryHints.clear()
    for (const client of remotes.values()) client.close()
    remotes.clear()
  }
  win.once('closed',releaseRemotes)
  win.webContents.on('render-process-gone', (_event, details) => {
    releaseRemotes()
    logRendererFailure(`渲染进程退出 reason=${details.reason} exitCode=${details.exitCode}`)
  })
  win.webContents.on('console-message', ({ level, message, lineNumber, sourceId }) => {
    if (level === 'error') logRendererFailure(`${sourceId}:${lineNumber} ${message}`)
  })
  win.on('unresponsive', () => logRendererFailure('主窗口无响应'))
  win.on('responsive', () => mlog('Renderer', '主窗口恢复响应'))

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

  // 记录为主窗，供托盘 / 全局热键 / 悬浮球定位
  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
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

ipcMain.handle('pty:create', (event, options: { cols: number; rows: number; cwd?: string; remote?: RemoteBinding; ticket?: string }) => {
  const id = nextPtyId++
  if (options.remote) {
    requireWorkspaceWindow(event)
    const send = (channel:string, data:unknown) => {
      if (!event.sender.isDestroyed()) event.sender.send(channel,id,data)
    }
    const target = binding(options.remote)
    // The PTY can report Claude's cwd before the independent attach proof returns.
    let reported: string | undefined
    let feed: ReturnType<typeof directoryReporter>
    const resetReporter = () => {
      reported = undefined
      feed = managedDirectoryReporter(client.target, path => {
        reported = path
        if (client.status.phase === 'connected') remember()
      })
    }
    const remember = () => {
      if (reported) directoryHints.set(id, { key: 'tmux:' + id + ':' + client.target.identity, path: reported })
    }
    const client: RemoteAttach = new RemoteAttach(target, {
      spawn: (args,cols,rows) => pty.spawn(sshExecutable,args,{ cols,rows,name:'xterm-256color',env:{...process.env,TERM:'xterm-256color'} }),
      probe,
    }, data => { feed(data); send('pty:data',data) }, status => {
      if (status.phase === 'connected') remember()
      else { forgetDirectory(id); resetReporter() }
      send('remote:status',status)
    }, options.cols,options.rows,options.ticket)
    remotes.set(id,client)
    client.request()
    return {id,pid:0}
  }
  const shellPath = getDefaultShell()
  const effectiveCwd = options.cwd || process.env.USERPROFILE || process.cwd()
  mlog('PTY', `Creating PTY #${id}, shell: ${shellPath}, cols: ${options.cols}, rows: ${options.rows}, cwd: ${effectiveCwd}`)

  try {
    const proc = pty.spawn(shellPath, [], {
      name: 'xterm-256color',
      cols: options.cols || 120,
      rows: options.rows || 40,
      cwd: effectiveCwd,
      // Windows ConPTY 不会像 Unix PTY 一样根据 name 设置 TERM；SSH 需要真实终端能力。
      env: { ...process.env, TERM: 'xterm-256color' } as Record<string, string>,
    })

    ptyProcesses.set(id, proc)
    mlog('PTY', `#${id} spawned, PID: ${proc.pid}`)

    const report = directoryReporter(path => {
      void fileOrigin(id).then(origin => {
        if (origin?.manual && ptyProcesses.get(id) === proc) directoryHints.set(id, {key: origin.key, path})
      }).catch(() => {})
    })
    proc.onData((data) => {
      report(data)
      BrowserWindow.getAllWindows().forEach(win => {
        win.webContents.send('pty:data', id, data)
      })
    })

    proc.onExit(({ exitCode }) => {
      forgetDirectory(id)
      mlog('PTY', `#${id} exited with code ${exitCode}`)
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
  if (remotes.has(id)) { requireWorkspaceWindow(_event); return remotes.get(id)!.write(data) }
  const proc = ptyProcesses.get(id)
  if (proc) proc.write(data)
})

ipcMain.handle('pty:resize', (_event, id: number, cols: number, rows: number) => {
  if (remotes.has(id)) { requireWorkspaceWindow(_event); return remotes.get(id)!.resize(cols,rows) }
  const proc = ptyProcesses.get(id)
  if (proc) proc.resize(cols, rows)
})

ipcMain.handle('pty:kill', (_event, id: number) => {
  requireWorkspaceWindow(_event)
  forgetDirectory(id)
  if (remotes.has(id)) { requireWorkspaceWindow(_event); remotes.get(id)!.close(); remotes.delete(id); return }
  const proc = ptyProcesses.get(id)
  if (proc) {
    proc.kill()
    ptyProcesses.delete(id)
  }
})

// 检测 PTY 中是否有指定名称的子进程在运行（幂等恢复保护）
ipcMain.handle('pty:isProcessRunning', async (_event, id: number, processName: string) => {
  // H-8: 验证 processName，防止命令注入
  if (!processName || !/^[\w.\-]+$/.test(processName)) return false
  const proc = ptyProcesses.get(id)
  if (!proc) return false
  try {
    // node-pty 暴露 pid；Agent 可能经过 npm/node 多层启动，因此要递归检查整个子树。
    return await hasDescendantProcess(proc.pid, processName)
  } catch {
    return false
  }
})

// 检测 PTY 的整个子进程树中是否有 Claude/Codex，避免把外部 Agent 的会话归到普通终端。
ipcMain.handle('pty:localTask', async (_event, id: number) => {
  const proc = ptyProcesses.get(id)
  if (!proc || process.platform !== 'win32') return null
  return findOwnedLocalTask(proc.pid, await readWindowsProcesses(), homedir())
})

ipcMain.handle('pty:isAgentRunning', async (_event, id: number) => {
  const proc = ptyProcesses.get(id)
  if (!proc) return false
  try {
    return await hasAgentDescendant(proc.pid)
  } catch {
    return false
  }
})

// 远端会话所在 pane 里是否还有 ssh 之类的远程启动器进程；ssh 退出后 ClaudeUsageBar 据此立即解绑远端 monitor
ipcMain.handle('pty:isRemoteLaunched', async (_event, id: number) => {
  if (remotes.has(id)) return remotes.get(id)!.status.phase === 'connected'
  const proc = ptyProcesses.get(id)
  if (!proc) return false
  try {
    if (process.platform === 'win32') {
      return await hasWindowsDescendant(proc.pid, isRemoteLauncherRecord)
    }
    const output = await runProcessCommand('pgrep', ['-P', String(proc.pid), '-la'], 3000)
    return output.split('\n').some(isRemoteLauncherPgrepLine)
  } catch {
    // 探测失败（pgrep 缺失/超时等）不能当成"ssh 已退出"，否则会误解绑仍在活动的远端会话
    return true
  }
})

// ─── 文件系统 + 智能粘贴 ───

setupFileSystemIPC()
ipcMain.handle('remote:directory', (e,id:number) => { requireWorkspaceWindow(e); return locateDirectory(id) })
ipcMain.handle('remote:bindingRoot', (e,id:number,value:RemoteBinding) => {
  requireWorkspaceWindow(e)
  const client = remotes.get(id), b = binding(value)
  if (!client || client.target.host !== b.host || client.target.session !== b.session ||
      (b.claudeSessionId && client.target.claudeSessionId && b.claudeSessionId !== client.target.claudeSessionId)) throw Error('工作区绑定不匹配')
  if ((b.root && client.target.root !== b.root) || (b.claudeSessionId && !client.target.claudeSessionId)) {
    forgetDirectory(id)
    if (b.root) client.target.root = b.root
    if (b.claudeSessionId) client.target.claudeSessionId = b.claudeSessionId
  }
})
setupRemoteFiles(async (id,key) => {
  const view = await locateDirectory(id)
  if (!view || view.key !== key) throw Error('远端目录已切换或尚未接回')
  return directories.client(id,key)
},requireWorkspaceWindow)
ipcMain.handle('remote:status', (e,id:number) => {requireWorkspaceWindow(e); return remotes.get(id)?.status})
ipcMain.handle('remote:retry', (e,id:number) => {requireWorkspaceWindow(e); remotes.get(id)?.request(true)})
ipcMain.handle('remote:prefer', (e,id:number|null) => {requireWorkspaceWindow(e); for (const [key,c] of remotes) c.preferred=key===id})
function retryWaiting() {
  for (const c of remotes.values()) if (c.preferred && c.status.phase==='waiting') c.request(true)
  for (const client of remotes.values()) if (client.status.phase === 'waiting') client.request()
}
ipcMain.handle('remote:wake', e=>{requireWorkspaceWindow(e); retryWaiting()})
app.whenReady().then(()=>powerMonitor.on('resume',retryWaiting))
// V6-2：终端滚动缓冲的落盘/读取 IPC
setupSessionBufferIPC()
setupSmartPaste()
setupConfigIPC()
setupCustomCommandsIPC()
setupClaudeTeamsIPC()
setupClaudeMonitorIPC()
// 远端用量中继：设置面板"复制安装命令"
ipcMain.handle('relay:installCommand', () => buildInstallCommand(relaySource))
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
// Socket API 被外部程序调用后把主窗带到前台。
// 用与托盘一致的 setAlwaysOnTop 序列 —— Windows 会阻止后台进程直接抢焦点，
// 单纯 show + focus 往往只让任务栏闪烁。
ipcMain.handle('window:focus', () => {
  const win = getMainWindowSafe()
  if (!win || win.isDestroyed()) return
  try {
    if (win.isMinimized()) win.restore()
    win.setAlwaysOnTop(true)
    win.show()
    win.focus()
    win.setAlwaysOnTop(false)
    win.moveTop()
  } catch (e: any) {
    console.warn('[Window] focus failed:', e?.message)
  }
})

// ─── 通知 ───

ipcMain.handle('notify:toast', (_event, title: string, body: string) => {
  showToast(title, body)
})

// ─── 会话 ───

  ipcMain.handle('session:save', (_event, data: any) => {
    if (!saveSession(data)) throw new Error('会话保存失败')
  // workspace 增删或 cwd 变更后同步刷新路径白名单，
  // 否则新建 workspace 的文件树/预览会被 H-1 校验拦住
  refreshAllowedRoots()
})
ipcMain.handle('session:load', () => {
  return loadSession()
})

// ─── 应用生命周期 ───

// 单实例锁 — 防止重复启动
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  // 已有实例在运行，弹窗提示后退出
  app.whenReady().then(() => {
    const { dialog } = require('electron')
    dialog.showMessageBoxSync({
      type: 'info',
      title: 'ttmux 已在运行',
      message: 'ttmux 已有一个实例正在运行。\n\n请在系统托盘（右下角 ↗）找到 ttmux 图标，单击即可恢复窗口。',
      buttons: ['确定'],
    })
    app.exit(0)
  })
} else {
  // 当第二个实例尝试启动时，恢复已有窗口
  app.on('second-instance', () => {
    const win = getMainWindowSafe()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
  })
}

app.whenReady().then(() => {
  if (!gotLock) return  // 第二实例已在上面处理退出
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
        // 必须定位到主窗 —— 悬浮球也是 BrowserWindow，发给它这条消息会丢
        const host = getMainWindowSafe()
        host?.webContents.send('browser:open-tab', url)
      } catch {}
      return { action: 'deny' }
    })
  })

  // 启动 Socket API 服务器（CLI 接入点）
  // 用 getMainWindowSafe 而非 getFocusedWindow —— 悬浮球聚焦时
  // getFocusedWindow 会返回悬浮球，CLI 命令就发错窗口了
  startSocketServer(() => getMainWindowSafe())

  const localAppData = process.env.LOCALAPPDATA
  if (process.platform === 'win32' && app.isPackaged && localAppData) {
    win.once('ready-to-show', () => {
      const visible = () => !win.isDestroyed() && !savingBeforeQuit && !isQuitting
      void offerFirstRunInstall(rawFs, {
        exe: process.execPath, localAppData, userData: app.getPath('userData'),
      }, {
        choose: async target => {
          if (!visible()) return 'dismiss'
          const { response } = await dialog.showMessageBox(win, {
            type: 'question', title: '首次运行 ttmux', message: '如何运行 ttmux？',
            detail: '安装会将完整程序复制到：\n' + target + '\n\n便携运行将直接使用当前目录，不复制文件。',
            buttons: ['安装到本机', '便携运行'], defaultId: 1, cancelId: 1,
          })
          return !visible() ? 'dismiss' : response === 0 ? 'install' : 'portable'
        },
        copying: work => {
          win.setProgressBar(2)
          const finish = () => {
            installInFlight = undefined
            if (!win.isDestroyed()) win.setProgressBar(-1)
          }
          installInFlight = work.then(finish, finish)
        },
        installed: async exe => {
          if (visible()) await dialog.showMessageBox(win, {
            type: 'info', message: 'ttmux 已安装到本机',
            detail: '当前会话继续运行。下次可从此处启动：\n' + exe,
          })
        },
      }).catch(error => {
        if (visible()) dialog.showErrorBox('ttmux 安装提示', String(error.message || error))
      })
    })
  }

  // 创建系统托盘
  try {
    createTray(() => getMainWindowSafe())
  } catch (e: any) {
    console.warn('Tray creation failed:', e.message)
  }

  // V6-3：注册 Quake 模式全局热键（默认 Alt+Space 呼出/收回主窗）
  try {
    setupQuakeHotkey(() => getMainWindowSafe())
  } catch (e: any) {
    console.warn('Quake hotkey setup failed:', e.message)
  }

  // 创建悬浮球
  try {
    createFloatingBall(() => getMainWindowSafe())
  } catch (e: any) {
    console.warn('FloatingBall creation failed:', e.message)
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // 不退出 — 窗口关闭只是隐藏到托盘
  // 真正退出由托盘 Quit 菜单触发 app.quit()，先等待会话保存。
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
