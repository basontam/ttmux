// SSH 远程工作区 — 通过 ssh2 创建远程 PTY 通道
import { ipcMain } from 'electron'
import { Client, ClientChannel } from 'ssh2'
import { readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { BrowserWindow } from 'electron'

interface SshConfig {
  host: string
  port?: number
  username: string
  privateKeyPath?: string
  password?: string
}

const sshConnections = new Map<number, { client: Client; stream: ClientChannel | null }>()
let nextSshId = 1

export function setupSshIPC() {
  ipcMain.handle('ssh:connect', async (_event, config: SshConfig) => {
    const id = nextSshId++
    const client = new Client()

    return new Promise<{ id: number }>((resolve, reject) => {
      client.on('ready', () => {
        client.shell({ rows: 40, cols: 120, term: 'xterm-256color' }, (err, stream) => {
          if (err) {
            reject(err)
            return
          }
          sshConnections.set(id, { client, stream })

          stream.on('data', (data: Buffer) => {
            BrowserWindow.getAllWindows().forEach(win => {
              win.webContents.send('ssh:data', id, data.toString('utf-8'))
            })
          })

          stream.on('close', () => {
            BrowserWindow.getAllWindows().forEach(win => {
              win.webContents.send('ssh:close', id)
            })
            client.end()
            sshConnections.delete(id)
          })

          resolve({ id })
        })
      })

      client.on('error', (err) => {
        reject(err)
      })

      // 解析认证方式
      const connectOpts: any = {
        host: config.host,
        port: config.port || 22,
        username: config.username,
        readyTimeout: 10000,
        keepaliveInterval: 30000,
      }

      if (config.password) {
        connectOpts.password = config.password
      } else if (config.privateKeyPath) {
        try {
          connectOpts.privateKey = readFileSync(config.privateKeyPath)
        } catch (e: any) {
          reject(new Error(`Cannot read private key: ${e.message}`))
          return
        }
      } else {
        // 默认使用 ~/.ssh/id_rsa 或 id_ed25519
        const keyCandidates = ['id_ed25519', 'id_rsa']
        for (const name of keyCandidates) {
          const p = join(homedir(), '.ssh', name)
          if (existsSync(p)) {
            try {
              connectOpts.privateKey = readFileSync(p)
              break
            } catch {}
          }
        }
      }

      client.connect(connectOpts)
    })
  })

  ipcMain.handle('ssh:write', (_event, id: number, data: string) => {
    const conn = sshConnections.get(id)
    if (conn?.stream) conn.stream.write(data)
  })

  ipcMain.handle('ssh:resize', (_event, id: number, cols: number, rows: number) => {
    const conn = sshConnections.get(id)
    if (conn?.stream) conn.stream.setWindow(rows, cols, 0, 0)
  })

  ipcMain.handle('ssh:disconnect', (_event, id: number) => {
    const conn = sshConnections.get(id)
    if (conn) {
      conn.stream?.end()
      conn.client.end()
      sshConnections.delete(id)
    }
  })

  // 解析 ~/.ssh/config 中的 hosts
  ipcMain.handle('ssh:listHosts', () => {
    const configPath = join(homedir(), '.ssh', 'config')
    if (!existsSync(configPath)) return []

    try {
      const content = readFileSync(configPath, 'utf-8')
      const hosts: { alias: string; hostname: string; user?: string; port?: number }[] = []
      let current: any = null

      for (const line of content.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue

        const [key, ...rest] = trimmed.split(/\s+/)
        const value = rest.join(' ')

        if (key.toLowerCase() === 'host') {
          if (current?.alias && !current.alias.includes('*')) hosts.push(current)
          current = { alias: value }
        } else if (current) {
          if (key.toLowerCase() === 'hostname') current.hostname = value
          else if (key.toLowerCase() === 'user') current.user = value
          else if (key.toLowerCase() === 'port') current.port = Number(value)
        }
      }
      if (current?.alias && !current.alias.includes('*')) hosts.push(current)

      return hosts
    } catch {
      return []
    }
  })
}

export function cleanupSshConnections() {
  sshConnections.forEach(({ client, stream }) => {
    stream?.end()
    client.end()
  })
  sshConnections.clear()
}
