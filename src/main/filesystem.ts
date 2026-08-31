// 文件系统 IPC — 提供给渲染进程的文件浏览能力
import { ipcMain, dialog, BrowserWindow } from 'electron'
import { readdirSync, statSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs'
import { join, basename, resolve, relative, isAbsolute, dirname } from 'path'
import { homedir } from 'os'
import { loadSession } from './session'

interface FileEntry {
  name: string
  path: string
  isDir: boolean
  children?: FileEntry[]
}

// ─── H-1 路径白名单（防渲染端被攻破后读取全盘）───

/**
 * 允许访问的根目录集合。来源：
 *  1. 所有 workspace 的 cwd（session.json，App.tsx 在 workspaces 变化时即时落盘）
 *  2. ~/.ttmux（截图粘贴、日志等自有数据）
 *  3. ~/.claude* （CLAUDE.md / Vault 会话读取需要）
 *  4. 用户通过 fs:pickDir 主动选择的目录（运行时追加）
 * 用 Set 缓存，session:save 时由 refreshAllowedRoots() 更新，避免每次读盘。
 */
let allowedRoots: string[] = []
const runtimeGrantedRoots = new Set<string>()
// 用户通过文件树实际浏览过的目录（仅授权其直属文件的读取，不含子树递归）
const browsedDirs = new Set<string>()

function normalizeRoot(p: string): string {
  // Windows 大小写不敏感，统一小写比较，防大小写变体绕过
  return resolve(p).toLowerCase()
}

export function refreshAllowedRoots(): void {
  const home = homedir()
  const roots = new Set<string>()

  roots.add(normalizeRoot(join(home, '.ttmux')))
  roots.add(normalizeRoot(join(home, '.claude')))
  roots.add(normalizeRoot(join(home, '.claude-internal')))
  roots.add(normalizeRoot(join(home, '.codex')))
  roots.add(normalizeRoot(join(home, '.gemini')))

  try {
    const session = loadSession()
    for (const ws of session?.workspaces ?? []) {
      if (ws.cwd) roots.add(normalizeRoot(ws.cwd))
    }
  } catch {
    // session 读取失败不应导致白名单为空而全盘拒绝
  }

  for (const r of runtimeGrantedRoots) roots.add(r)

  allowedRoots = [...roots]
}

/** 用户主动通过对话框选目录 → 运行时授权（含其子树） */
export function grantRuntimeRoot(dir: string): void {
  runtimeGrantedRoots.add(normalizeRoot(dir))
  refreshAllowedRoots()
}

/** 硬拦的系统敏感目录（即使是 workspace 祖先链也不放行） */
const SENSITIVE_DIRS = [
  'c:\\windows', 'c:\\program files', 'c:\\program files (x86)',
  'c:\\programdata', 'c:\\$recycle.bin',
]

function isSensitive(p: string): boolean {
  return SENSITIVE_DIRS.some(d => p === d || p.startsWith(d + '\\'))
}

/**
 * 校验 target 是否位于任一白名单根目录内。
 * 用 path.relative 而非 startsWith —— 后者会让 C:\proj-evil 误匹配 C:\proj 前缀。
 */
function isPathAllowed(target: string): boolean {
  if (allowedRoots.length === 0) refreshAllowedRoots()
  const t = normalizeRoot(target)
  const inRoots = allowedRoots.some(base => {
    if (t === base) return true
    const rel = relative(base, t)
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  })
  if (inRoots) return true
  // 放行「用户已通过文件树浏览过的目录」的直属文件（不含其子目录），
  // 使「向上导航后点开文件预览」可用，同时不等于放开整盘。
  const parent = normalizeRoot(dirname(t))
  return browsedDirs.has(parent) && !isSensitive(parent)
}

/**
 * 目录浏览的宽松校验：除白名单子树外，额外允许 workspace 的「祖先目录链」。
 * 原因：FileTreePane 的「上一级」按钮（goUp）需要能向上导航，
 * 若只允许子树，用户点一次上一级就得到空列表 —— 安全加固反而弄坏功能。
 * 只放行「列目录 / stat」这类元数据操作；读文件内容仍走 isPathAllowed。
 */
function isDirListingAllowed(target: string): boolean {
  const t = normalizeRoot(target)
  if (isSensitive(t)) return false
  if (isPathAllowed(t)) return true
  // 是否为任一白名单根的祖先（即 base 在 t 之内）
  return allowedRoots.some(base => {
    const rel = relative(t, base)
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  })
}

/** 校验失败时抛错，错误信息不回显完整路径（避免信息泄露给被注入的渲染端） */
function assertPathAllowed(target: string): string {
  const safePath = resolve(target)
  if (!isPathAllowed(safePath)) {
    console.warn(`[FS] blocked out-of-scope access: ${safePath}`)
    throw new Error('Access denied: path is outside allowed workspace directories')
  }
  return safePath
}

export function setupFileSystemIPC() {
  refreshAllowedRoots()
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
    // 用户主动选择即视为授权，加入白名单（否则新目录的文件树/预览会被拦）
    grantRuntimeRoot(result.filePaths[0])
    return result.filePaths[0]
  })
  // 读取目录
  ipcMain.handle('fs:readDir', (_event, dirPath: string) => {
    const safePath = resolve(dirPath)
    // 目录列举用宽松规则（允许向上导航到 workspace 祖先），但拦系统敏感目录
    if (!isDirListingAllowed(safePath)) {
      console.warn(`[FS] readDir denied: ${safePath}`)
      return []
    }
    // 用户已通过文件树浏览到此目录 → 授权读取该目录内的文件（不含子目录递归），
    // 使「向上导航后点开文件预览」可用，同时不放开整盘。
    browsedDirs.add(normalizeRoot(safePath))
    try {
      const entries = readdirSync(safePath)
        .filter(name => !name.startsWith('.') && name !== 'node_modules' && name !== '.git')
        .map(name => {
          const fullPath = join(safePath, name)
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
    let safePath: string
    try {
      safePath = assertPathAllowed(filePath)
    } catch (e: any) {
      return `Error reading file: ${e.message}`
    }
    try {
      return readFileSync(safePath, 'utf-8')
    } catch (e: any) {
      return `Error reading file: ${e.message}`
    }
  })

  // 读取二进制文件 (返回 Uint8Array, 用于 xlsx/pdf/图片)
  ipcMain.handle('fs:readFileBuffer', (_event, filePath: string) => {
    const safePath = assertPathAllowed(filePath)
    try {
      const buf = readFileSync(safePath)
      return new Uint8Array(buf)
    } catch (e: any) {
      throw new Error(`Failed to read: ${e.message}`)
    }
  })

  // 文件统计 (大小、修改时间)
  ipcMain.handle('fs:stat', (_event, filePath: string) => {
    const safePath = resolve(filePath)
    // stat 只暴露元数据（大小/时间），与目录列举同级，用宽松规则
    // 否则向上导航后文件树无法显示条目信息
    if (!isDirListingAllowed(safePath)) return null
    try {
      const st = statSync(safePath)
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

  // git log (最近 N 条提交)
  ipcMain.handle('fs:gitLog', (_event, cwd: string, count: number = 50) => {
    try {
      const { execSync } = require('child_process')
      const output = execSync(
        `git log --oneline --format="%H|%h|%s|%an|%ar" -${count}`,
        { cwd, encoding: 'utf-8', timeout: 8000 }
      )
      return (output as string).trim().split('\n').filter(Boolean).map(line => {
        const [hash, short, message, author, time] = line.split('|')
        return { hash, short, message, author, time }
      })
    } catch {
      return []
    }
  })

  // 列出所有 git 分支
  ipcMain.handle('fs:gitBranchList', (_event, cwd: string) => {
    try {
      const { execSync } = require('child_process')
      const output = execSync('git branch -a --format="%(refname:short)|%(HEAD)"', {
        cwd, encoding: 'utf-8', timeout: 5000,
      })
      return (output as string).trim().split('\n').filter(Boolean).map(line => {
        const [name, isCurrent] = line.split('|')
        return { name: name.trim(), current: isCurrent.trim() === '*' }
      })
    } catch {
      return []
    }
  })

  // T6：git push / pull（此前完全缺失，用户只能切到终端手敲）
  // 同样用 execFileSync 参数数组；超时给足网络时间
  ipcMain.handle('fs:gitPush', (_event, cwd: string) => {
    try {
      const { execFileSync } = require('child_process')
      const out = execFileSync('git', ['push'], {
        cwd, encoding: 'utf-8', timeout: 60000,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      return { ok: true, output: ((out as string) || '').trim() || 'Pushed.' }
    } catch (e: any) {
      // git 把进度与错误都写 stderr，这里才是真实原因（如 rejected / no upstream）
      const msg = (e.stderr || e.stdout || e.message || '').toString().trim()
      return { ok: false, error: msg || 'push failed' }
    }
  })

  ipcMain.handle('fs:gitPull', (_event, cwd: string) => {
    try {
      const { execFileSync } = require('child_process')
      // --ff-only：避免在 GUI 里静默产生 merge commit 或触发交互式编辑器
      const out = execFileSync('git', ['pull', '--ff-only'], {
        cwd, encoding: 'utf-8', timeout: 60000,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      return { ok: true, output: ((out as string) || '').trim() || 'Pulled.' }
    } catch (e: any) {
      const msg = (e.stderr || e.stdout || e.message || '').toString().trim()
      return { ok: false, error: msg || 'pull failed' }
    }
  })

  // git stage files
  // H-2 修复 shell 注入：原实现 execSync(`git add "${f}"`) 下，
  // 文件名含反引号 / $(...) / & 等会被 shell 解释执行。
  // execFileSync + 参数数组不经过 shell；`--` 终止选项解析，防 `-x` 开头的文件名被当作 flag。
  ipcMain.handle('fs:gitAdd', (_event, cwd: string, files: string[]) => {
    try {
      const { execFileSync } = require('child_process')
      if (!Array.isArray(files) || files.length === 0) return { error: 'no files specified' }
      execFileSync('git', ['add', '--', ...files], {
        cwd, encoding: 'utf-8', timeout: 5000,
      })
      return true
    } catch (e: any) {
      return { error: e.message }
    }
  })

  // git commit
  ipcMain.handle('fs:gitCommit', (_event, cwd: string, message: string) => {
    try {
      const { execFileSync } = require('child_process')
      if (!message || !message.trim()) return { error: 'empty commit message' }
      // message 作为独立参数传入，无需转义；换行、引号、$() 均安全
      execFileSync('git', ['commit', '-m', message], {
        cwd, encoding: 'utf-8', timeout: 10000,
      })
      return true
    } catch (e: any) {
      return { error: e.message }
    }
  })

  // 读取 CLAUDE.md 文件（项目级 + 全局）
  ipcMain.handle('fs:readMemory', (_event, cwd: string) => {
    const results: { type: string; path: string; content: string }[] = []
    const home = homedir()

    // 项目级 CLAUDE.md
    if (cwd) {
      const projectMd = join(cwd, 'CLAUDE.md')
      try {
        if (existsSync(projectMd)) {
          results.push({ type: 'project', path: projectMd, content: readFileSync(projectMd, 'utf-8') })
        }
      } catch {}
    }

    // 全局 CLAUDE.md
    const globalPaths = [
      join(home, '.claude-internal', 'CLAUDE.md'),
      join(home, '.claude', 'CLAUDE.md'),
    ]
    for (const gp of globalPaths) {
      try {
        if (existsSync(gp)) {
          results.push({ type: 'global', path: gp, content: readFileSync(gp, 'utf-8') })
          break
        }
      } catch {}
    }

    return results
  })

  // 写入 CLAUDE.md 文件
  ipcMain.handle('fs:writeMemory', (_event, filePath: string, content: string) => {
    try {
      // 写操作同样受白名单约束（比读取更敏感）
      const safePath = assertPathAllowed(filePath)
      // 仅允许写 .md / .json 记忆文件，防越权改写工程内任意源码
      if (!/\.(md|json)$/i.test(safePath)) {
        return { error: 'Only .md / .json files can be written here' }
      }
      const dir = require('path').dirname(safePath)
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      writeFileSync(safePath, content, 'utf-8')
      return true
    } catch (e: any) {
      return { error: e.message }
    }
  })
}
