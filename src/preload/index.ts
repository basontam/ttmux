// Preload 脚本 — 安全地暴露 IPC API 给渲染进程
import { contextBridge, ipcRenderer } from 'electron'

export type PtyApi = {
  create: (options: { cols: number; rows: number; cwd?: string }) => Promise<{ id: number; pid: number }>
  write: (id: number, data: string) => Promise<void>
  resize: (id: number, cols: number, rows: number) => Promise<void>
  kill: (id: number) => Promise<void>
  onData: (callback: (id: number, data: string) => void) => void
  onExit: (callback: (id: number, exitCode: number) => void) => void
}

export type WindowApi = {
  minimize: () => void
  maximize: () => void
  close: () => void
}

contextBridge.exposeInMainWorld('ttmux', {
  pty: {
    create: (options: { cols: number; rows: number; cwd?: string }) =>
      ipcRenderer.invoke('pty:create', options),
    write: (id: number, data: string) =>
      ipcRenderer.invoke('pty:write', id, data),
    resize: (id: number, cols: number, rows: number) =>
      ipcRenderer.invoke('pty:resize', id, cols, rows),
    kill: (id: number) =>
      ipcRenderer.invoke('pty:kill', id),
    isProcessRunning: (id: number, processName: string) =>
      ipcRenderer.invoke('pty:isProcessRunning', id, processName),
    onData: (callback: (id: number, data: string) => void) => {
      ipcRenderer.on('pty:data', (_event, id, data) => callback(id, data))
    },
    onExit: (callback: (id: number, exitCode: number) => void) => {
      ipcRenderer.on('pty:exit', (_event, id, exitCode) => callback(id, exitCode))
    },
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
  },
  fs: {
    readDir: (path: string) => ipcRenderer.invoke('fs:readDir', path),
    readFile: (path: string) => ipcRenderer.invoke('fs:readFile', path),
    readFileBuffer: (path: string) => ipcRenderer.invoke('fs:readFileBuffer', path),
    stat: (path: string) => ipcRenderer.invoke('fs:stat', path),
    gitDiff: (cwd: string) => ipcRenderer.invoke('fs:gitDiff', cwd),
    gitStatus: (cwd: string) => ipcRenderer.invoke('fs:gitStatus', cwd),
    gitBranch: (cwd: string) => ipcRenderer.invoke('fs:gitBranch', cwd),
    home: () => ipcRenderer.invoke('fs:home'),
    pickDir: () => ipcRenderer.invoke('fs:pickDir'),
  },
  paste: {
    image: () => ipcRenderer.invoke('paste:image'),
    filePaths: (paths: string[]) => ipcRenderer.invoke('paste:filePaths', paths),
  },
  notify: {
    toast: (title: string, body: string) => ipcRenderer.invoke('notify:toast', title, body),
  },
  session: {
    save: (data: any) => ipcRenderer.invoke('session:save', data),
    load: () => ipcRenderer.invoke('session:load'),
  },
  config: {
    load: () => ipcRenderer.invoke('config:load'),
    save: (config: any) => ipcRenderer.invoke('config:save', config),
    path: () => ipcRenderer.invoke('config:path'),
  },
  socket: {
    onRequest: (cb: (req: { id: number; action: string; params: any }) => void) => {
      ipcRenderer.on('socket:request', (_event, req) => cb(req))
    },
    respond: (id: number, result: any) => {
      ipcRenderer.send('socket:response', id, result)
    },
    onNotify: (cb: (params: any) => void) => {
      ipcRenderer.on('socket:notify', (_event, params) => cb(params))
    },
  },
  claude: {
    bind: (paneId: number, cwd: string) => ipcRenderer.invoke('claude:bind', paneId, cwd),
    unbind: (paneId: number) => ipcRenderer.invoke('claude:unbind', paneId),
    state: (paneId: number) => ipcRenderer.invoke('claude:state', paneId),
    rescan: (paneId: number) => ipcRenderer.invoke('claude:rescan', paneId),
    onUpdate: (cb: (states: Record<number, any>) => void) => {
      ipcRenderer.on('claude:update', (_event, states) => cb(states))
    },
  },
  vault: {
    scan: () => ipcRenderer.invoke('vault:scan'),
    readSession: (filePath: string) => ipcRenderer.invoke('vault:readSession', filePath),
    findSessionByCwd: (cwd: string) => ipcRenderer.invoke('vault:findSessionByCwd', cwd),
  },
  url: {
    detect: (paneId: number, text: string) => ipcRenderer.invoke('url:detect', paneId, text),
    openExternal: (url: string) => ipcRenderer.invoke('url:openExternal', url),
  },
  browser: {
    onOpenTab: (cb: (url: string) => void) => {
      ipcRenderer.on('browser:open-tab', (_event, url) => cb(url))
    },
  },
  completion: {
    getCommands: () => ipcRenderer.invoke('completion:getCommands'),
  },
  recent: {
    list: () => ipcRenderer.invoke('recent:list'),
    add: (folderPath: string) => ipcRenderer.invoke('recent:add', folderPath),
    clear: () => ipcRenderer.invoke('recent:clear'),
  },
  menu: {
    on: (channel: string, cb: (...args: any[]) => void) => {
      const wrap = (_e: any, ...args: any[]) => cb(...args)
      ipcRenderer.on(channel, wrap)
      return () => ipcRenderer.removeListener(channel, wrap)
    },
  },
  updater: {
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    onAvailable: (cb: (info: { version: string; releaseNotes: string; releaseDate: string }) => void) => {
      ipcRenderer.on('updater:available', (_event, info) => cb(info))
    },
    onProgress: (cb: (data: { percent: number }) => void) => {
      ipcRenderer.on('updater:progress', (_event, data) => cb(data))
    },
    onDownloaded: (cb: (data: { path: string; version: string }) => void) => {
      ipcRenderer.on('updater:downloaded', (_event, data) => cb(data))
    },
    onError: (cb: (data: { message: string }) => void) => {
      ipcRenderer.on('updater:error', (_event, data) => cb(data))
    },
  },
})
