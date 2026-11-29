// Preload 脚本 — 安全地暴露 IPC API 给渲染进程
import { contextBridge, ipcRenderer, webUtils } from 'electron'

export type PtyApi = {
  create: (options: { cols: number; rows: number; cwd?: string }) => Promise<{ id: number; pid: number }>
  write: (id: number, data: string) => Promise<void>
  resize: (id: number, cols: number, rows: number) => Promise<void>
  kill: (id: number) => Promise<void>
  isProcessRunning: (id: number, processName: string) => Promise<boolean>
  isAgentRunning: (id: number) => Promise<boolean>
  isRemoteLaunched: (id: number) => Promise<boolean>
  onData: (callback: (id: number, data: string) => void) => void
  onExit: (callback: (id: number, exitCode: number) => void) => void
}

export type WindowApi = {
  minimize: () => void
  maximize: () => void
  close: () => void
}

contextBridge.exposeInMainWorld('ttmux', {
  remote: {
    prefer:(id:number|null)=>ipcRenderer.invoke('remote:prefer',id),
    directory: (id:number)=>ipcRenderer.invoke('remote:directory',id),
    bindingRoot: (id:number,target:unknown)=>ipcRenderer.invoke('remote:bindingRoot',id,target),
    files: (id:number,key:string,req:string,op:string,path:string,offset?:number)=>ipcRenderer.invoke('remote:files',id,req,op,path,offset,key),
    cancel: (req:string)=>ipcRenderer.invoke('remote:cancel',req),
    onProgress: (cb:(req:string,bytes:number,size:number)=>void)=>{
      const f=(_e:unknown,req:string,n:number,size:number)=>cb(req,n,size)
      ipcRenderer.on('remote:progress',f); return ()=>ipcRenderer.removeListener('remote:progress',f)
    },
    status: (id:number) => ipcRenderer.invoke('remote:status',id),
    retry: (id:number) => ipcRenderer.invoke('remote:retry',id),
    wake: () => ipcRenderer.invoke('remote:wake'),
    onStatus: (cb: (id:number,status:any)=>void) => {
      const f = (_e:unknown,id:number,s:unknown) => cb(id,s)
      ipcRenderer.on('remote:status',f); return () => ipcRenderer.removeListener('remote:status',f)
    },
  },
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
    isAgentRunning: (id: number) =>
      ipcRenderer.invoke('pty:isAgentRunning', id),
    isRemoteLaunched: (id: number) => ipcRenderer.invoke('pty:isRemoteLaunched', id),
    onData: (callback: (id: number, data: string) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, id: number, data: string) => callback(id, data)
      ipcRenderer.on('pty:data', handler)
      return () => ipcRenderer.removeListener('pty:data', handler)
    },
    onExit: (callback: (id: number, exitCode: number) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, id: number, exitCode: number) => callback(id, exitCode)
      ipcRenderer.on('pty:exit', handler)
      return () => ipcRenderer.removeListener('pty:exit', handler)
    },
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    // Socket API 被外部调用（如 ServerSync 点"启动 Claude"）时需要把主窗带到前台，
    // 否则用户看不到刚创建的工作区
    focus: () => ipcRenderer.invoke('window:focus'),
  },
  fs: {
    readDir: (path: string) => ipcRenderer.invoke('fs:readDir', path),
    readFile: (path: string) => ipcRenderer.invoke('fs:readFile', path),
    readFileBuffer: (path: string) => ipcRenderer.invoke('fs:readFileBuffer', path),
    stat: (path: string) => ipcRenderer.invoke('fs:stat', path),
    gitDiff: (cwd: string) => ipcRenderer.invoke('fs:gitDiff', cwd),
    gitStatus: (cwd: string) => ipcRenderer.invoke('fs:gitStatus', cwd),
    gitBranch: (cwd: string) => ipcRenderer.invoke('fs:gitBranch', cwd),
    gitLog: (cwd: string, count?: number) => ipcRenderer.invoke('fs:gitLog', cwd, count),
    gitBranchList: (cwd: string) => ipcRenderer.invoke('fs:gitBranchList', cwd),
    gitAdd: (cwd: string, files: string[]) => ipcRenderer.invoke('fs:gitAdd', cwd, files),
    gitCommit: (cwd: string, message: string) => ipcRenderer.invoke('fs:gitCommit', cwd, message),
    gitPush: (cwd: string) => ipcRenderer.invoke('fs:gitPush', cwd),
    gitPull: (cwd: string) => ipcRenderer.invoke('fs:gitPull', cwd),
    readMemory: (cwd: string) => ipcRenderer.invoke('fs:readMemory', cwd),
    writeMemory: (filePath: string, content: string) => ipcRenderer.invoke('fs:writeMemory', filePath, content),
    home: () => ipcRenderer.invoke('fs:home'),
    pickDir: () => ipcRenderer.invoke('fs:pickDir'),
  },
  paste: {
    pathForFile: (file: File) => webUtils.getPathForFile(file),
    image: () => ipcRenderer.invoke('paste:image'),
    filePaths: (paths: string[]) => ipcRenderer.invoke('paste:filePaths', paths),
  },
  notify: {
    toast: (title: string, body: string) => ipcRenderer.invoke('notify:toast', title, body),
    agentNeedsAttention: (info: { agent: string; tool: string; message: string }) =>
      ipcRenderer.invoke('floatingBall:agentNeedsAttention', info),
  },
  localTask: (ptyId: number) => ipcRenderer.invoke('pty:localTask', ptyId),
  session: {
    onFlush: (cb: () => Promise<void>) => {
      const handler = async (_event: Electron.IpcRendererEvent, id: string) => {
        try {
          await cb()
          ipcRenderer.send('session:flushed', id, true)
        } catch (error) {
          console.error('[Session] 退出前保存失败:', error)
          ipcRenderer.send('session:flushed', id, false)
        }
      }
      ipcRenderer.on('session:flush', handler)
      return () => ipcRenderer.removeListener('session:flush', handler)
    },
    save: (data: any) => ipcRenderer.invoke('session:save', data),
    load: () => ipcRenderer.invoke('session:load'),
    // V6-2：终端滚动缓冲跨重启持久化
    saveBuffer: (key: string, content: string) => ipcRenderer.invoke('session:saveBuffer', key, content),
    loadBuffer: (key: string) => ipcRenderer.invoke('session:loadBuffer', key),
    pruneBuffers: (validKeys: string[]) => ipcRenderer.invoke('session:pruneBuffers', validKeys),
  },
  config: {
    load: () => ipcRenderer.invoke('config:load'),
    save: (config: any) => ipcRenderer.invoke('config:save', config),
    path: () => ipcRenderer.invoke('config:path'),
  },
  memories: {
    load: (cwd?: string) => ipcRenderer.invoke('memories:load', cwd),
    save: (memories: any[], cwd?: string) => ipcRenderer.invoke('memories:save', memories, cwd),
  },
  prompts: {
    load: () => ipcRenderer.invoke('prompts:load'),
    save: (prompts: any[]) => ipcRenderer.invoke('prompts:save', prompts),
  },
  socket: {
    onRequest: (cb: (req: { id: number; action: string; params: any }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, req: { id: number; action: string; params: any }) => cb(req)
      ipcRenderer.on('socket:request', handler)
      return () => ipcRenderer.removeListener('socket:request', handler)
    },
    respond: (id: number, result: any) => {
      ipcRenderer.send('socket:response', id, result)
    },
    onNotify: (cb: (params: any) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, params: any) => cb(params)
      ipcRenderer.on('socket:notify', handler)
      return () => ipcRenderer.removeListener('socket:notify', handler)
    },
  },
  claude: {
    bind: (paneId: number, cwd: string) => ipcRenderer.invoke('claude:bind', paneId, cwd),
    unbind: (paneId: number) => ipcRenderer.invoke('claude:unbind', paneId),
    state: (paneId: number) => ipcRenderer.invoke('claude:state', paneId),
    rescan: (paneId: number) => ipcRenderer.invoke('claude:rescan', paneId),
    usageHistory: (paneId: number) => ipcRenderer.invoke('claude:usageHistory', paneId),
    ingest: (paneId: number, json: string) => ipcRenderer.invoke('claude:ingest', paneId, json),
    setActivePane: (paneId: number) => ipcRenderer.invoke('claude:setActivePane', paneId),
    onUpdate: (cb: (states: Record<number, any>) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, states: Record<number, any>) => cb(states)
      ipcRenderer.on('claude:update', handler)
      return () => ipcRenderer.removeListener('claude:update', handler)
    },
  },
  relay: {
    installCommand: () => ipcRenderer.invoke('relay:installCommand'),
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
      const handler = (_event: Electron.IpcRendererEvent, url: string) => cb(url)
      ipcRenderer.on('browser:open-tab', handler)
      return () => ipcRenderer.removeListener('browser:open-tab', handler)
    },
  },
  // B5：悬浮球迷你面板点击会话 → 主窗聚焦到对应 pane
  onFocusPane: (cb: (paneId: number) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, paneId: number) => cb(paneId)
    ipcRenderer.on('ttmux:focus-pane', handler)
    return () => ipcRenderer.removeListener('ttmux:focus-pane', handler)
  },
  // V6-1：Trigger 引擎命中上报（终端输出正则匹配 → 桌宠事件 / 系统通知）
  reportTrigger: (info: { paneId: number; action: string; ruleName: string; line: string }) =>
    ipcRenderer.invoke('ball:reportTrigger', info),
  // V6-3：Quake 模式全局热键
  hotkey: {
    get: () => ipcRenderer.invoke('hotkey:get'),
    set: (accelerator: string) => ipcRenderer.invoke('hotkey:set', accelerator),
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
      const handler = (_event: Electron.IpcRendererEvent, info: { version: string; releaseNotes: string; releaseDate: string }) => cb(info)
      ipcRenderer.on('updater:available', handler)
      return () => ipcRenderer.removeListener('updater:available', handler)
    },
    onProgress: (cb: (data: { percent: number }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: { percent: number }) => cb(data)
      ipcRenderer.on('updater:progress', handler)
      return () => ipcRenderer.removeListener('updater:progress', handler)
    },
    onDownloaded: (cb: (data: { path: string; version: string }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: { path: string; version: string }) => cb(data)
      ipcRenderer.on('updater:downloaded', handler)
      return () => ipcRenderer.removeListener('updater:downloaded', handler)
    },
    onError: (cb: (data: { message: string }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: { message: string }) => cb(data)
      ipcRenderer.on('updater:error', handler)
      return () => ipcRenderer.removeListener('updater:error', handler)
    },
  },
})
