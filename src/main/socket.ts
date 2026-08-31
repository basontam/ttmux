// Named Pipe IPC 服务器 — 让外部 CLI 与主进程通信
import { createServer, Server, Socket } from 'net'
import { BrowserWindow, app } from 'electron'
import { mlog } from './log'

const PIPE_NAME = '\\\\.\\pipe\\ttmux'

export interface SocketRequest {
  id: number
  method: string
  params: any
}

export interface SocketResponse {
  id: number
  result?: any
  error?: { code: number; message: string }
}

let server: Server | null = null
let nextRequestId = 1
const pendingRequests = new Map<number, (response: any) => void>()

export function startSocketServer(getMainWindow: () => BrowserWindow | null) {
  if (server) return

  server = createServer((socket: Socket) => {
    mlog('Socket', 'Client connected')
    let buffer = ''

    socket.on('data', (data) => {
      buffer += data.toString('utf-8')
      // 按行分割（每条消息一行 JSON）
      let newlineIdx: number
      while ((newlineIdx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newlineIdx).trim()
        buffer = buffer.slice(newlineIdx + 1)
        if (!line) continue

        try {
          const req: SocketRequest = JSON.parse(line)
          handleRequest(req, socket, getMainWindow())
        } catch (e: any) {
          const errResp: SocketResponse = {
            id: 0,
            error: { code: -32700, message: `Parse error: ${e.message}` }
          }
          socket.write(JSON.stringify(errResp) + '\n')
        }
      }
    })

    socket.on('error', (err) => {
      console.error('[Socket] Error:', err.message)
    })

    socket.on('end', () => {
      mlog('Socket', 'Client disconnected')
    })
  })

  server.listen(PIPE_NAME, () => {
    mlog('Socket', `Listening on ${PIPE_NAME}`)
  })

  server.on('error', (err) => {
    console.error('[Socket] Server error:', err.message)
  })
}

export function stopSocketServer() {
  if (server) {
    server.close()
    server = null
  }
}

function handleRequest(req: SocketRequest, socket: Socket, win: BrowserWindow | null) {
  const respond = (result?: any, error?: any) => {
    const resp: SocketResponse = { id: req.id }
    if (error) resp.error = error
    else resp.result = result
    socket.write(JSON.stringify(resp) + '\n')
  }

  switch (req.method) {
    case 'ping':
      respond('pong')
      break

    case 'list_workspaces':
      // 通过 IPC 询问渲染进程
      askRenderer(win, 'list_workspaces').then(result => respond(result))
      break

    case 'new_workspace':
      askRenderer(win, 'new_workspace', req.params).then(result => respond(result))
      break

    case 'split':
      askRenderer(win, 'split', req.params).then(result => respond(result))
      break

    case 'send_keys':
      askRenderer(win, 'send_keys', req.params).then(result => respond(result))
      break

    case 'open_browser':
      askRenderer(win, 'open_browser', req.params).then(result => respond(result))
      break

    case 'notify':
      // 直接触发通知
      if (win) {
        win.webContents.send('socket:notify', req.params)
      }
      respond('ok')
      break

    case 'capture':
      askRenderer(win, 'capture', req.params).then(result => respond(result))
      break

    case 'info':
      respond({
        // T8：原用 process.env.npm_package_version —— 只在 npm 脚本环境下有值，
        // 打包后恒为 fallback '0.1.0'，导致 CLI 报告的版本永远是错的
        version: app.getVersion(),
        platform: process.platform,
        pid: process.pid,
        windowCount: BrowserWindow.getAllWindows().length,
      })
      break

    default:
      respond(undefined, { code: -32601, message: `Method not found: ${req.method}` })
  }
}

function askRenderer(win: BrowserWindow | null, action: string, params?: any): Promise<any> {
  return new Promise((resolve) => {
    if (!win) {
      resolve(null)
      return
    }
    const id = nextRequestId++
    pendingRequests.set(id, resolve)
    win.webContents.send('socket:request', { id, action, params })
    setTimeout(() => {
      if (pendingRequests.has(id)) {
        pendingRequests.delete(id)
        resolve(null)
      }
    }, 5000)
  })
}

export function handleRendererResponse(id: number, result: any) {
  const cb = pendingRequests.get(id)
  if (cb) {
    pendingRequests.delete(id)
    cb(result)
  }
}
