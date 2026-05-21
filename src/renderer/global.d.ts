// 全局类型声明 — window.ttmux API（由 preload 脚本暴露）
export {}

declare global {
  interface Window {
    ttmux: {
      pty: {
        create: (opts: { cols: number; rows: number; cwd?: string }) => Promise<{ id: number; pid: number }>
        write: (id: number, data: string) => Promise<void>
        resize: (id: number, cols: number, rows: number) => Promise<void>
        kill: (id: number) => Promise<void>
        isProcessRunning: (id: number, processName: string) => Promise<boolean>
        onData: (cb: (id: number, data: string) => void) => void
        onExit: (cb: (id: number, exitCode: number) => void) => void
      }
      window: {
        minimize: () => void
        maximize: () => void
        close: () => void
      }
      fs: {
        readDir: (path: string) => Promise<any[]>
        readFile: (path: string) => Promise<string>
        readFileBuffer: (path: string) => Promise<ArrayBuffer>
        stat: (path: string) => Promise<any>
        gitDiff: (cwd: string) => Promise<string>
        gitStatus: (cwd: string) => Promise<string>
        gitBranch: (cwd: string) => Promise<string>
        home: () => Promise<string>
        pickDir: () => Promise<string | null>
      }
      paste: {
        image: () => Promise<string | null>
        filePaths: (paths: string[]) => Promise<string | null>
      }
      notify: {
        toast: (title: string, body: string) => Promise<void>
      }
      session: {
        save: (data: any) => Promise<void>
        load: () => Promise<any>
      }
      config: {
        load: () => Promise<any>
        save: (config: any) => Promise<void>
        path: () => Promise<string>
      }
      socket: {
        onRequest: (cb: (req: { id: number; action: string; params: any }) => void) => void
        respond: (id: number, result: any) => void
        onNotify: (cb: (params: any) => void) => void
      }
      claude: {
        bind: (paneId: number, cwd: string) => Promise<void>
        unbind: (paneId: number) => Promise<void>
        state: (paneId: number) => Promise<any>
        rescan: (paneId: number) => Promise<void>
        onUpdate: (cb: (states: Record<number, any>) => void) => void
      }
      vault: {
        scan: () => Promise<any[]>
        readSession: (filePath: string) => Promise<string>
        findSessionByCwd: (cwd: string) => Promise<{ sessionId: string; title: string; updatedAt: number; messageCount: number } | null>
      }
      url: {
        detect: (paneId: number, text: string) => Promise<any>
        openExternal: (url: string) => Promise<void>
      }
      browser: {
        onOpenTab: (cb: (url: string) => void) => void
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
        onAvailable: (cb: (info: { version: string; releaseNotes: string; releaseDate: string }) => void) => void
        onProgress: (cb: (data: { percent: number }) => void) => void
        onDownloaded: (cb: (data: { path: string; version: string }) => void) => void
        onError: (cb: (data: { message: string }) => void) => void
      }
    }
  }
}
