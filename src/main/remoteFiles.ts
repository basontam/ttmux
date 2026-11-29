import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { execFile, spawn } from 'child_process'
import { randomUUID } from 'crypto'
import { createWriteStream, rmSync } from 'fs'
import { lstat, mkdir, mkdtemp, rename, rm, link } from 'fs/promises'
import { dirname, extname, join } from 'path'
import { homedir } from 'os'
import { Transform } from 'stream'
import { pipeline } from 'stream/promises'
import { promisify } from 'util'
import { quote, sshArgs, sshExecutable } from './remoteAttach'
import type { FileClient, FileOrigin } from './fileDiscovery'
import helper from '../../resources/remote/workspace-read.py?raw'

const exec = promisify(execFile)
const MAX_PREVIEW = 8 * 1024 * 1024
function helperArgs(target: FileOrigin, req: object) {
  const encoded = Buffer.from(JSON.stringify(req)).toString('base64')
  return ['-o', 'PermitLocalCommand=no', '-o', 'RemoteCommand=none', '-o', 'ClearAllForwardings=yes',
    '-o', 'ForwardAgent=no', ...(target.options || []), ...sshArgs(target.host, false),
    'python3 -I -B -c ' + quote(helper) + ' ' + quote(encoded)]
}
export async function discoverDirectory(target: FileOrigin, hint: string | undefined, signal: AbortSignal) {
  const {stdout} = await exec(sshExecutable, helperArgs(target, { op: 'directory', root: target.root,
    session: target.session, identity: target.identity, hint, manual: target.manual }), {
    windowsHide: true, timeout: 13000, maxBuffer: 8192, signal,
  })
  return JSON.parse(stdout)
}
function args(client: FileClient, op: string, path: string, extra: Record<string, unknown> = {}) {
  if (
    !client.target.root ||
    typeof path !== 'string' ||
    path.length > 4096 ||
    (path && path.split('/').some((p) => !p || p === '.' || p === '..' || /[\x00-\x1f]/.test(p)))
  )
    throw Error('项目路径无效')
  return helperArgs(client.target, { root: client.target.root, path, op, ...extra })
}
async function json(
  client: FileClient,
  op: string,
  path: string,
  signal: AbortSignal,
  extra?: Record<string, unknown>,
) {
  const { stdout } = await exec(sshExecutable, args(client, op, path, extra), {
    windowsHide: true,
    timeout: 15000,
    maxBuffer: 1024 * 1024,
    signal,
  }).catch((e) => {
    throw Error(
      signal.aborted
        ? '已取消'
        : String(e.stderr || '远端目录不可用，请检查项目路径、SSH 和 Python 3')
            .trim()
            .slice(-300),
    )
  })
  return JSON.parse(stdout)
}
export function setupRemoteFiles(
  clientFor: (id: number, key: string) => Promise<FileClient>,
  check: (e: Electron.IpcMainInvokeEvent) => void,
) {
  const running = new Map<string, AbortController>()
  const cacheBase = join(homedir(), '.ttmux', 'previews')
  let cache: Promise<string> | undefined
  let cacheDir: string | undefined
  app.on('will-quit', () => {
    for (const c of running.values()) c.abort()
  })
  ipcMain.handle('remote:cancel', (_e, request: string) => {
    check(_e)
    running.get(request)?.abort()
  })
  ipcMain.handle('remote:files', async (e, id: number, req: string, op: string, path: string, offset = 0, key: string) => {
    check(e)
    if (!/^[\w-]{1,80}$/.test(req) || running.has(req)) throw Error('无效请求')
    const controller = new AbortController(),
      signal = controller.signal
    const abort = () => controller.abort()
    running.set(req, controller)
    let stage: string | undefined
    let c: FileClient | undefined
    try {
      c = await clientFor(id, key)
      c.lifetime.signal.throwIfAborted()
      signal.throwIfAborted()
      c.lifetime.signal.addEventListener('abort', abort, { once: true })
      if (op === 'list') return await json(c, 'list', path, signal, { offset })
      if (op !== 'preview' && op !== 'download') throw Error('不支持的操作')
      const { size, version } = await json(c, 'stat', path, signal)
      if (!Number.isSafeInteger(size) || size < 0 || typeof version !== 'string')
        throw Error('远端元数据无效')
      let dest: string
      let previous: Awaited<ReturnType<typeof lstat>> | undefined
      const name = path
        .split('/')
        .pop()!
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
        .replace(/[ .]+$/, '')
      const safeName = !name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? '_' + name : name
      if (op === 'preview') {
        if (size > MAX_PREVIEW) throw Error('文件超过 8 MiB，请下载查看')
        cache ??= mkdir(cacheBase, { recursive: true })
          .then(() => mkdtemp(join(cacheBase, 'session-')))
          .then((dir) => (cacheDir = dir))
        const folder = join(await cache, randomUUID())
        await mkdir(folder)
        dest = join(folder, safeName.slice(0, 150))
        if (/\.(exe|dll|lnk|bat|cmd|ps1|com|msi|scr|url)$/i.test(extname(dest)))
          throw Error('此类型仅支持下载')
      } else {
        const win = BrowserWindow.fromWebContents(e.sender)
        if (!win) throw Error('保存窗口不可用')
        const choice = await dialog.showSaveDialog(win, {
          defaultPath: safeName,
          properties: ['showOverwriteConfirmation'],
        })
        if (choice.canceled || !choice.filePath) return null
        dest = choice.filePath
        previous = await lstat(dest).catch((err) => {
          if (err.code === 'ENOENT') return undefined
          throw err
        })
        if (previous && !previous.isFile()) throw Error('请选择普通文件')
      }
      signal.throwIfAborted()
      stage = join(dirname(dest), '.ttmux-' + randomUUID() + '.part')
      const ssh = spawn(sshExecutable, args(c, 'read', path, { version }), {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        signal,
      })
      const done = new Promise<void>((resolve, reject) => {
        ssh.once('error', reject)
        ssh.once('close', (code) => (code === 0 ? resolve() : reject(Error('远端读取中断或文件已变化'))))
      })
      ssh.stderr.resume()
      let received = 0,
        last = 0
      const idle = setTimeout(abort, 60000)
      const count = new Transform({
        transform(chunk, _enc, cb) {
          idle.refresh()
          received += chunk.length
          if (received > size) return cb(Error('文件大小已变化'))
          if (Date.now() - last > 120 || received === size) {
            last = Date.now()
            if (!e.sender.isDestroyed()) e.sender.send('remote:progress', req, received, size)
          }
          cb(null, chunk)
        },
      })
      const streaming = pipeline(ssh.stdout, count, createWriteStream(stage, { flags: 'wx', mode: 0o600 }), {
        signal,
      })
      try {
        await Promise.all([done, streaming])
      } finally {
        clearTimeout(idle)
        ssh.kill()
        await Promise.allSettled([done, streaming])
      }
      signal.throwIfAborted()
      if (received !== size) throw Error('传输不完整')
      if (previous) {
        const now = await lstat(dest)
        if (now.ino !== previous.ino || now.size !== previous.size || now.mtimeMs !== previous.mtimeMs)
          throw Error('本地目标已变化，未覆盖')
        await rename(stage, dest)
      } else if (op === 'preview') await rename(stage, dest)
      else await link(stage, dest) // exclusive publication; do not replace a file that appeared during download
      return dest
    } finally {
      c?.lifetime.signal.removeEventListener('abort', abort)
      controller.abort()
      running.delete(req)
      if (stage) await rm(stage, { force: true }).catch(() => {})
    }
  })
  // Each run owns its private preview directory; never remove a user-selected download.
  app.on('will-quit', () => {
    if (cacheDir) {
      try {
        rmSync(cacheDir, { recursive: true, force: true })
      } catch {
        /* open preview on Windows */
      }
    }
  })
}
