// 文件系统 IPC — 提供给渲染进程的文件浏览能力
import { ipcMain, dialog, BrowserWindow } from 'electron'
import { readdirSync, statSync, readFileSync } from 'fs'
import { join, basename } from 'path'
import { homedir } from 'os'

interface FileEntry {
  name: string
  path: string
  isDir: boolean
  children?: FileEntry[]
}

export function setupFileSystemIPC() {
  // 获取主目录
  ipcMain.handle('fs:home', () => homedir())

  // 选择目录对话框
  ipcMain.handle('fs:pickDir', async () => {
    const win = BrowserWindow.getFocusedWindow()
    if (!win) return null
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })
  // 读取目录
  ipcMain.handle('fs:readDir', (_event, dirPath: string) => {
    try {
      const entries = readdirSync(dirPath)
        .filter(name => !name.startsWith('.') && name !== 'node_modules' && name !== '.git')
        .map(name => {
          const fullPath = join(dirPath, name)
          try {
            const stat = statSync(fullPath)
            const entry: FileEntry = {
              name,
              path: fullPath,
              isDir: stat.isDirectory(),
            }
            // 浅层展开第一级子目录
            if (entry.isDir) {
              try {
                entry.children = readdirSync(fullPath)
                  .filter(n => !n.startsWith('.') && n !== 'node_modules')
                  .slice(0, 50) // 限制数量
                  .map(n => ({
                    name: n,
                    path: join(fullPath, n),
                    isDir: statSync(join(fullPath, n)).isDirectory(),
                  }))
              } catch { entry.children = [] }
            }
            return entry
          } catch {
            return { name, path: fullPath, isDir: false }
          }
        })
        .sort((a, b) => {
          if (a.isDir && !b.isDir) return -1
          if (!a.isDir && b.isDir) return 1
          return a.name.localeCompare(b.name)
        })

      return entries
    } catch (e: any) {
      console.error(`[FS] readDir failed: ${e.message}`)
      return []
    }
  })

  // 读取文件内容
  ipcMain.handle('fs:readFile', (_event, filePath: string) => {
    try {
      return readFileSync(filePath, 'utf-8')
    } catch (e: any) {
      return `Error reading file: ${e.message}`
    }
  })

  // 读取二进制文件 (返回 Uint8Array, 用于 xlsx/pdf/图片)
  ipcMain.handle('fs:readFileBuffer', (_event, filePath: string) => {
    try {
      const buf = readFileSync(filePath)
      return new Uint8Array(buf)
    } catch (e: any) {
      throw new Error(`Failed to read: ${e.message}`)
    }
  })

  // 文件统计 (大小、修改时间)
  ipcMain.handle('fs:stat', (_event, filePath: string) => {
    try {
      const st = statSync(filePath)
      return {
        size: st.size,
        mtime: st.mtimeMs,
        isFile: st.isFile(),
        isDirectory: st.isDirectory(),
      }
    } catch {
      return null
    }
  })

  // 获取 git diff (完整 unified 格式)
  ipcMain.handle('fs:gitDiff', (_event, cwd: string) => {
    try {
      const { execSync } = require('child_process')
      // -U3 = 3 lines of context; --no-color 避免颜色码
      const output = execSync('git diff --no-color -U3 HEAD', {
        cwd,
        encoding: 'utf-8',
        timeout: 8000,
        maxBuffer: 10 * 1024 * 1024, // 10MB
      })
      return output as string
    } catch (e: any) {
      // 仓库未初始化 / 无变更 / 不是 git 仓库
      return ''
    }
  })

  // 获取 git status (机器可读格式)
  ipcMain.handle('fs:gitStatus', (_event, cwd: string) => {
    try {
      const { execSync } = require('child_process')
      const output = execSync('git status --porcelain', {
        cwd, encoding: 'utf-8', timeout: 5000,
      })
      return output as string
    } catch {
      return ''
    }
  })

  // 当前 git 分支
  ipcMain.handle('fs:gitBranch', (_event, cwd: string) => {
    try {
      const { execSync } = require('child_process')
      const output = execSync('git rev-parse --abbrev-ref HEAD', {
        cwd, encoding: 'utf-8', timeout: 3000,
      })
      return (output as string).trim()
    } catch {
      return ''
    }
  })
}
