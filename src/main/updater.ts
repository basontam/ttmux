// 自动更新 — 内网 HTTP 轮询 + 静默下载安装
import { BrowserWindow, app, ipcMain } from 'electron'
import { createWriteStream, unlinkSync } from 'fs'
import { join } from 'path'
import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import http from 'http'
import https from 'https'
import { mlog } from './log'

interface UpdateInfo {
  version: string
  url: string
  sha256?: string
  releaseNotes?: string
  releaseDate?: string
}

// 简单 semver 比较：返回 true 如果 remote > local
function isNewerVersion(remote: string, local: string): boolean {
  const r = remote.split('.').map(Number)
  const l = local.split('.').map(Number)
  for (let i = 0; i < Math.max(r.length, l.length); i++) {
    const rv = r[i] || 0
    const lv = l[i] || 0
    if (rv > lv) return true
    if (rv < lv) return false
  }
  return false
}

// HTTP/HTTPS GET 请求，返回 Buffer（带超时）
function fetchUrl(url: string, timeoutMs = 10000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http
    const req = client.get(url, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        // 跟随重定向
        fetchUrl(res.headers.location, timeoutMs).then(resolve).catch(reject)
        return
      }
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode}`))
        return
      }
      const chunks: Buffer[] = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve(Buffer.concat(chunks)))
      res.on('error', reject)
    })
    req.on('error', reject)
    req.setTimeout(timeoutMs, () => {
      req.destroy()
      reject(new Error('Request timeout'))
    })
  })
}

// 下载文件到本地路径，带进度回调
function downloadFile(
  url: string,
  destPath: string,
  onProgress: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http
    const doRequest = (reqUrl: string) => {
      const req = client.get(reqUrl, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          doRequest(res.headers.location)
          return
        }
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode}`))
          return
        }
        const totalBytes = parseInt(res.headers['content-length'] || '0', 10)
        let downloadedBytes = 0
        const fileStream = createWriteStream(destPath)

        res.on('data', (chunk: Buffer) => {
          downloadedBytes += chunk.length
          if (totalBytes > 0) {
            onProgress(Math.round((downloadedBytes / totalBytes) * 100))
          }
        })

        res.pipe(fileStream)
        fileStream.on('finish', () => {
          fileStream.close()
          resolve()
        })
        fileStream.on('error', (err) => {
          fileStream.close()
          reject(err)
        })
        res.on('error', reject)
      })
      req.on('error', reject)
      req.setTimeout(30000, () => {
        req.destroy()
        reject(new Error('Download connection timeout'))
      })
    }
    doRequest(url)
  })
}

// SHA256 校验
function verifySha256(filePath: string, expectedHash: string): boolean {
  const fileBuffer = readFileSync(filePath)
  const hash = createHash('sha256').update(fileBuffer).digest('hex')
  return hash.toLowerCase() === expectedHash.toLowerCase()
}

let notifiedVersion: string | null = null
let checkInterval: ReturnType<typeof setInterval> | null = null
let downloadedFilePath: string | null = null
let latestUpdateInfo: UpdateInfo | null = null

export function setupAutoUpdater(getMainWindow: () => BrowserWindow | null, getUpdateUrl: () => string) {
  const currentVersion = app.getVersion()

  async function checkForUpdates() {
    const updateUrl = getUpdateUrl()
    if (!updateUrl) return

    try {
      const latestJsonUrl = updateUrl.endsWith('/')
        ? `${updateUrl}latest.json`
        : `${updateUrl}/latest.json`

      const buf = await fetchUrl(latestJsonUrl)
      const info: UpdateInfo = JSON.parse(buf.toString('utf-8'))

      if (!info.version || !info.url || !info.sha256) {
        console.warn('[Updater] Invalid latest.json: missing version, url, or sha256')
        return
      }

      if (!isNewerVersion(info.version, currentVersion)) {
        return
      }

      // 重复通知抑制
      if (notifiedVersion === info.version) return
      notifiedVersion = info.version
      latestUpdateInfo = info

      mlog('Updater', `New version available: ${info.version} (current: ${currentVersion})`)

      const win = getMainWindow()
      if (win && !win.isDestroyed()) {
        win.webContents.send('updater:available', {
          version: info.version,
          releaseNotes: info.releaseNotes || '',
          releaseDate: info.releaseDate || '',
        })
      }
    } catch (e: any) {
      console.warn('[Updater] Check failed:', e.message)
    }
  }

  // IPC: 手动触发检测，返回结果
  ipcMain.handle('updater:check', async () => {
    notifiedVersion = null // 允许重新通知
    const updateUrl = getUpdateUrl()
    if (!updateUrl) return { status: 'no-url' }

    try {
      const latestJsonUrl = updateUrl.endsWith('/')
        ? `${updateUrl}latest.json`
        : `${updateUrl}/latest.json`

      const buf = await fetchUrl(latestJsonUrl)
      const info: UpdateInfo = JSON.parse(buf.toString('utf-8'))

      if (!info.version || !info.url || !info.sha256) {
        return { status: 'error', message: '服务器返回数据格式异常（缺少 SHA256）' }
      }

      if (!isNewerVersion(info.version, currentVersion)) {
        return { status: 'up-to-date', version: currentVersion }
      }

      notifiedVersion = info.version
      latestUpdateInfo = info

      const win = getMainWindow()
      if (win && !win.isDestroyed()) {
        win.webContents.send('updater:available', {
          version: info.version,
          releaseNotes: info.releaseNotes || '',
          releaseDate: info.releaseDate || '',
        })
      }
      return { status: 'available', version: info.version }
    } catch (e: any) {
      return { status: 'error', message: e.message }
    }
  })

  // IPC: 触发下载
  ipcMain.handle('updater:download', async () => {
    if (!latestUpdateInfo) return { success: false, error: 'No update info' }

    const win = getMainWindow()
    const tempDir = app.getPath('temp')
    const fileName = `ttmux-setup-${latestUpdateInfo.version}-${Date.now()}.exe`
    const destPath = join(tempDir, fileName)

    try {
      await downloadFile(latestUpdateInfo.url, destPath, (percent) => {
        if (win && !win.isDestroyed()) {
          win.webContents.send('updater:progress', { percent })
        }
      })

      // SHA256 校验（强制）
      if (!latestUpdateInfo.sha256) {
        try { unlinkSync(destPath) } catch {}
        if (win && !win.isDestroyed()) {
          win.webContents.send('updater:error', { message: '更新包缺少 SHA256 校验信息，已拒绝安装' })
        }
        return { success: false, error: 'Missing SHA256' }
      }
      const valid = verifySha256(destPath, latestUpdateInfo.sha256)
      if (!valid) {
        try { unlinkSync(destPath) } catch {}
        if (win && !win.isDestroyed()) {
          win.webContents.send('updater:error', { message: 'SHA256 校验失败，文件可能损坏' })
        }
        return { success: false, error: 'SHA256 mismatch' }
      }

      downloadedFilePath = destPath

      if (win && !win.isDestroyed()) {
        win.webContents.send('updater:downloaded', { path: destPath, version: latestUpdateInfo.version })
      }

      return { success: true }
    } catch (e: any) {
      if (win && !win.isDestroyed()) {
        win.webContents.send('updater:error', { message: e.message })
      }
      return { success: false, error: e.message }
    }
  })

  // IPC: 触发安装（静默 NSIS + 退出）
  ipcMain.handle('updater:install', () => {
    if (!downloadedFilePath) return

    try {
      // NSIS 静默安装：/S = silent
      const child = spawn(downloadedFilePath, ['/S'], {
        detached: true,
        stdio: 'ignore',
      })
      child.unref()

      // 退出当前实例，让安装程序覆盖文件
      setTimeout(() => app.quit(), 500)
    } catch (e: any) {
      console.error('[Updater] Install spawn failed:', e.message)
    }
  })

  // 启动时延迟 5 秒开始第一次检测
  setTimeout(checkForUpdates, 5000)

  // 每 4 小时轮询一次
  checkInterval = setInterval(checkForUpdates, 4 * 60 * 60 * 1000)
}

export function stopAutoUpdater() {
  if (checkInterval) {
    clearInterval(checkInterval)
    checkInterval = null
  }
}
