// 全局类型声明 — window.ttmux API（由 preload 脚本暴露）
export {}
import type { FileDirectory, RemoteBinding, RemoteStatus } from '../shared/remoteWorkspace'

declare global {
  interface Window {
    ttmux: {
      remote: {
        prefer(id:number|null):Promise<void>
        directory(id:number):Promise<FileDirectory|null>
        bindingRoot(id:number,target:RemoteBinding):Promise<void>
        files(id:number,key:string,req:string,op:'list'|'preview'|'download',path:string,offset?:number):Promise<any>
        cancel(req:string):Promise<void>
        onProgress(cb:(req:string,bytes:number,size:number)=>void):()=>void
        status(id:number): Promise<RemoteStatus | undefined>
        retry(id:number): Promise<void>
        wake(): Promise<void>
        onStatus(cb:(id:number,s:RemoteStatus)=>void): ()=>void
      }
      pty: {
        create: (opts: { cols: number; rows: number; cwd?: string; remote?:RemoteBinding; ticket?:string }) => Promise<{ id: number; pid: number }>
        write: (id: number, data: string) => Promise<void>
        resize: (id: number, cols: number, rows: number) => Promise<void>
        kill: (id: number) => Promise<void>
        isProcessRunning: (id: number, processName: string) => Promise<boolean>
        isAgentRunning: (id: number) => Promise<boolean>
        isRemoteLaunched: (id: number) => Promise<boolean>
        onData: (cb: (id: number, data: string) => void) => () => void
        onExit: (cb: (id: number, exitCode: number) => void) => () => void
      }
      window: {
        minimize: () => void
        maximize: () => void
        close: () => void
        focus?: () => Promise<void>
      }
      fs: {
        readDir: (path: string) => Promise<any[]>
        readFile: (path: string) => Promise<string>
        readFileBuffer: (path: string) => Promise<ArrayBuffer>
        stat: (path: string) => Promise<any>
        gitDiff: (cwd: string) => Promise<string>
        gitStatus: (cwd: string) => Promise<string>
        gitBranch: (cwd: string) => Promise<string>
        gitLog: (cwd: string, count?: number) => Promise<{ hash: string; short: string; message: string; author: string; time: string }[]>
        gitBranchList: (cwd: string) => Promise<{ name: string; current: boolean }[]>
        gitAdd: (cwd: string, files: string[]) => Promise<true | { error: string }>
        gitCommit: (cwd: string, message: string) => Promise<true | { error: string }>
        gitPush: (cwd: string) => Promise<{ ok: boolean; output?: string; error?: string }>
        gitPull: (cwd: string) => Promise<{ ok: boolean; output?: string; error?: string }>
        readMemory: (cwd: string) => Promise<{ type: string; path: string; content: string }[]>
        writeMemory: (filePath: string, content: string) => Promise<true | { error: string }>
        home: () => Promise<string>
        pickDir: () => Promise<string | null>
      }
      paste: {
        pathForFile: (file: File) => string
        image: () => Promise<{ placeholder: string; path: string } | null>
        filePaths: (paths: string[]) => Promise<string | null>
      }
      notify: {
        toast: (title: string, body: string) => Promise<void>
        agentNeedsAttention: (info: { agent: string; tool: string; message: string }) => Promise<void>
      }
      localTask: (ptyId: number) => Promise<{ sessionId: string; cwd: string; restoreCommand: string } | null>
      session: {
        onFlush: (cb: () => Promise<void>) => () => void
        save: (data: any) => Promise<void>
        load: () => Promise<any>
        saveBuffer?: (key: string, content: string) => Promise<boolean>
        loadBuffer?: (key: string) => Promise<string | null>
        pruneBuffers?: (validKeys: string[]) => Promise<void>
      }
      config: {
        load: () => Promise<any>
        save: (config: any) => Promise<void>
        path: () => Promise<string>
      }
      memories: {
        load: (cwd?: string) => Promise<any[]>
        save: (memories: any[], cwd?: string) => Promise<void>
      }
      prompts: {
        load: () => Promise<any[]>
        save: (prompts: any[]) => Promise<void>
      }
      socket: {
        onRequest: (cb: (req: { id: number; action: string; params: any }) => void) => () => void
        respond: (id: number, result: any) => void
        onNotify: (cb: (params: any) => void) => () => void
      }
      claude: {
        bind: (paneId: number, cwd: string) => Promise<void>
        unbind: (paneId: number) => Promise<void>
        state: (paneId: number) => Promise<any>
        rescan: (paneId: number) => Promise<void>
        usageHistory: (paneId: number) => Promise<any[]>
        ingest: (paneId: number, json: string) => Promise<void>
        setActivePane: (paneId: number) => Promise<void>
        onUpdate: (cb: (states: Record<number, any>) => void) => () => void
      }
      relay: {
        installCommand: () => Promise<string>
      }
      vault: {
        scan: () => Promise<any[]>
        readSession: (filePath: string) => Promise<string>
        findSessionByCwd: (cwd: string) => Promise<{ sessionId: string; title: string; updatedAt: number; messageCount: number; agentVariant?: string } | null>
      }
      url: {
        detect: (paneId: number, text: string) => Promise<any>
        openExternal: (url: string) => Promise<void>
      }
      browser: {
        onOpenTab: (cb: (url: string) => void) => () => void
      }
      completion: {
        getCommands: () => Promise<string[]>
      }
      recent: {
        list: () => Promise<string[]>
        add: (folderPath: string) => Promise<string[]>
        clear: () => Promise<string[]>
      }
      menu: {
        on: (channel: string, cb: (...args: any[]) => void) => () => void
      }
      updater: {
        check: () => Promise<{ status: string; version?: string; message?: string }>
        download: () => Promise<{ success: boolean; error?: string }>
        install: () => Promise<void>
        onAvailable: (cb: (info: { version: string; releaseNotes: string; releaseDate: string }) => void) => () => void
        onProgress: (cb: (data: { percent: number }) => void) => () => void
        onDownloaded: (cb: (data: { path: string; version: string }) => void) => () => void
        onError: (cb: (data: { message: string }) => void) => () => void
      }
    }
  }
}
