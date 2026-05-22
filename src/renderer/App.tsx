import React, { useState, useCallback, useEffect, createContext, useContext, useRef } from 'react'
import { themes, ThemeName } from './utils/themeConfig'
import TitleBar from './components/TitleBar'
import Sidebar from './components/Sidebar'
import SplitContainer from './components/SplitContainer'
import NotificationPanel from './components/NotificationPanel'
import RightPanel, { RightPaneType } from './components/RightPanel'
import CommandPalette from './components/CommandPalette'
import SettingsPanel from './components/SettingsPanel'
import ClaudeUsageBar from './components/ClaudeUsageBar'
import NewWorkspaceDialog from './components/NewWorkspaceDialog'
import WorkspaceSwitcher from './components/WorkspaceSwitcher'
import { useHotkeys } from './hooks/useHotkeys'

export interface Workspace {
  id: number
  uuid: string
  name: string
  splits: SplitNode
  activePaneId: number
  notification?: string
  unread: boolean
  gitBranch?: string
  cwd?: string
  lastSession?: {
    sessionId: string
    title: string
    updatedAt: number
    messageCount: number
  }
}

export type SplitNode =
  | { type: 'leaf'; paneId: number }
  | { type: 'split'; direction: 'horizontal' | 'vertical'; ratio: number; first: SplitNode; second: SplitNode }

export interface PaneInfo {
  id: number
  ptyId: number | null
  title: string
  cwd: string
  type: 'terminal' | 'browser'
  url?: string
}

export interface Notification {
  id: number
  workspaceId: number
  paneId: number
  title: string
  body: string
  timestamp: number
  read: boolean
  agent?: string
}

let nextWorkspaceId = 1
let nextPaneId = 1
let nextNotifId = 1

const initialWs = createWorkspace('Terminal')
const initialPane: PaneInfo = { id: initialWs.activePaneId, ptyId: null, title: 'PowerShell', cwd: '', type: 'terminal' }

// ─── Theme Context ───
export const ThemeContext = createContext<{ theme: ThemeName; setTheme: (t: ThemeName) => void }>({
  theme: 'light',
  setTheme: () => {},
})
export const useTheme = () => useContext(ThemeContext)

export default function App() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([initialWs])
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(initialWs.id)
  const [sidebarVisible, setSidebarVisible] = useState(true)
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [notifPanelOpen, setNotifPanelOpen] = useState(false)
  const [panes, setPanes] = useState<Map<number, PaneInfo>>(new Map([[initialPane.id, initialPane]]))
  const [rightPaneType, setRightPaneType] = useState<RightPaneType>(null)
  const [selectedFile, setSelectedFile] = useState<string>('')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [sessionLoaded, setSessionLoaded] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [currentTheme, setCurrentTheme] = useState<ThemeName>('light')
  const [defaultAgent, setDefaultAgent] = useState<string>('claude-internal')
  const [showNewWsDialog, setShowNewWsDialog] = useState(false)
  const [showWsSwitcher, setShowWsSwitcher] = useState(false)
  // 渐进初始化：追踪哪些 workspace 已被激活（display:flex），其余 display:none
  const [initializedWsIds, setInitializedWsIds] = useState<Set<number>>(new Set([initialWs.id]))

  // 加载主题配置 + defaultAgent
  useEffect(() => {
    const applyTheme = (t: ThemeName) => {
      setCurrentTheme(t)
      document.documentElement.setAttribute('data-theme', t)
    }
    if (window.ttmux?.config?.load) {
      window.ttmux.config.load().then((cfg: any) => {
        const t = cfg?.theme === 'dark' ? 'dark' : 'light'
        applyTheme(t)
        if (cfg?.defaultAgent) setDefaultAgent(cfg.defaultAgent)
      })
    } else {
      applyTheme('light')
    }
    // 监听设置保存后的配置更新
    const onConfigUpdated = (e: any) => {
      const cfg = e.detail
      if (cfg?.defaultAgent) setDefaultAgent(cfg.defaultAgent)
    }
    window.addEventListener('ttmux:config-updated', onConfigUpdated)
    return () => window.removeEventListener('ttmux:config-updated', onConfigUpdated)
  }, [])

  const handleSetTheme = useCallback((t: ThemeName) => {
    setCurrentTheme(t)
    document.documentElement.setAttribute('data-theme', t)
  }, [])

  // ─── 会话持久化：启动时恢复工作区 ───
  useEffect(() => {
    if (!window.ttmux?.session?.load) {
      setSessionLoaded(true)
      return
    }
    window.ttmux.session.load().then(async (data: any) => {
      if (!data || !data.workspaces || data.workspaces.length === 0) {
        setSessionLoaded(true)
        return
      }
      // 重建工作区
      const restoredWs: Workspace[] = []
      const restoredPanes = new Map<number, PaneInfo>()
      for (const saved of data.workspaces) {
        const ws = createWorkspace(saved.name || 'Terminal', saved.uuid || undefined)
        ws.cwd = saved.cwd || ''
        if (saved.splitLayout) {
          ws.splits = sanitizeSplitTree(saved.splitLayout)
          // Fix activePaneId to match the restored layout (createWorkspace gave a stale fresh ID)
          const firstLeaf = findFirstLeaf(ws.splits)
          if (firstLeaf !== null) ws.activePaneId = firstLeaf
        }
        restoredWs.push(ws)
        // 为每个 leaf pane 创建 PaneInfo
        const leafIds = collectLeafPaneIds(ws.splits)
        for (const pid of leafIds) {
          if (!restoredPanes.has(pid)) {
            restoredPanes.set(pid, { id: pid, ptyId: null, title: 'PowerShell', cwd: saved.cwd || '', type: 'terminal' })
          }
        }
      }
      // Advance nextPaneId past all restored IDs to prevent future collision when splitting
      if (restoredPanes.size > 0) {
        const maxId = Math.max(...Array.from(restoredPanes.keys()))
        if (maxId >= nextPaneId) nextPaneId = maxId + 1
      }
      if (restoredWs.length > 0) {
        setWorkspaces(restoredWs)
        setActiveWorkspaceId(restoredWs[data.activeWorkspaceIndex || 0]?.id || restoredWs[0].id)
        setPanes(prev => {
          const merged = new Map(prev)
          restoredPanes.forEach((v, k) => merged.set(k, v))
          return merged
        })
        // 批量获取每个 workspace 的 lastSession 摘要
        if (window.ttmux?.vault?.findSessionByCwd) {
          const updates: Array<{ wsId: number; session: any }> = []
          for (const ws of restoredWs) {
            if (!ws.cwd) continue
            try {
              const session = await window.ttmux.vault.findSessionByCwd(ws.cwd)
              if (session) updates.push({ wsId: ws.id, session })
            } catch {}
          }
          if (updates.length > 0) {
            setWorkspaces(prev => prev.map(ws => {
              const match = updates.find(u => u.wsId === ws.id)
              return match ? { ...ws, lastSession: match.session } : ws
            }))
          }
        }
      }
      setSessionLoaded(true)
    }).catch(() => { setSessionLoaded(true) })
  }, [])

  // ─── 惰性恢复：PTY 就绪 + lastSession 就绪时自动 resume ───
  const resumedWsRef = useRef(new Set<number>())
  const readyPtysRef = useRef(new Map<number, number>()) // paneId → ptyId
  const workspacesRef = useRef(workspaces)
  useEffect(() => { workspacesRef.current = workspaces }, [workspaces])

  const tryResumeWs = useCallback(async (paneId: number) => {
    const ptyId = readyPtysRef.current.get(paneId)
    if (ptyId == null) return
    const ws = workspacesRef.current.find(w => collectLeafPaneIds(w.splits).includes(paneId))
    if (!ws?.lastSession?.sessionId || !ws.cwd) return
    if (resumedWsRef.current.has(ws.id)) return
    resumedWsRef.current.add(ws.id)

    // 幂等检测
    try {
      const isRunning = await window.ttmux.pty.isProcessRunning(ptyId, 'claude')
      if (isRunning) return
    } catch {}

    // 等待 shell 就绪（PowerShell 初始化需要时间）
    await new Promise(r => setTimeout(r, 800))

    // cd + resume
    const isWindows = navigator.platform.toLowerCase().includes('win')
    const cdCmd = isWindows ? `cd /d "${ws.cwd}"\r` : `cd "${ws.cwd}"\r`
    window.ttmux.pty.write(ptyId, cdCmd)
    setTimeout(() => {
      window.ttmux.pty.write(ptyId, `claude-internal --resume ${ws.lastSession!.sessionId}\r`)
    }, 300)
  }, [])

  // 监听 pty-ready 事件
  useEffect(() => {
    const handlePtyReady = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (!detail?.paneId || !detail?.ptyId) return
      readyPtysRef.current.set(detail.paneId, detail.ptyId)
      tryResumeWs(detail.paneId)
    }
    window.addEventListener('ttmux:pty-ready', handlePtyReady)
    return () => window.removeEventListener('ttmux:pty-ready', handlePtyReady)
  }, [tryResumeWs])

  // 当 workspaces 更新（lastSession 填充）时，重试所有已就绪的 PTY
  useEffect(() => {
    for (const [paneId] of readyPtysRef.current) {
      tryResumeWs(paneId)
    }
  }, [workspaces, tryResumeWs])

  // ─── 渐进初始化：活跃 workspace 就绪后，逐个激活其余 workspace（每个间隔 800ms）───
  useEffect(() => {
    const inactive = workspaces.filter(ws => !initializedWsIds.has(ws.id))
    if (inactive.length === 0) return
    let idx = 0
    const timer = setInterval(() => {
      if (idx >= inactive.length) { clearInterval(timer); return }
      setInitializedWsIds(prev => new Set(prev).add(inactive[idx].id))
      idx++
    }, 800)
    return () => clearInterval(timer)
  }, [workspaces.length]) // 只在 workspace 数量变化时重新调度

  // 确保切换到的 workspace 立即加入已初始化集合
  useEffect(() => {
    setInitializedWsIds(prev => {
      if (prev.has(activeWorkspaceId)) return prev
      return new Set(prev).add(activeWorkspaceId)
    })
  }, [activeWorkspaceId])

  // ─── 会话持久化：workspaces 变化时立即保存 ───
  useEffect(() => {
    if (!window.ttmux?.session?.save) return
    const data = {
      version: 1,
      workspaces: workspaces.map(ws => ({
        uuid: ws.uuid,
        name: ws.name,
        cwd: ws.cwd || '',
        splitLayout: ws.splits,
      })),
      activeWorkspaceIndex: workspaces.findIndex(ws => ws.id === activeWorkspaceId),
    }
    window.ttmux.session.save(data)
  }, [workspaces, activeWorkspaceId])

  const activeWorkspace = workspaces.find(w => w.id === activeWorkspaceId) || workspaces[0]
  if (!activeWorkspace) return <div className="h-full bg-term-bg" />

  // ─── 工作区 ───
  const addWorkspace = useCallback(() => {
    setShowNewWsDialog(true)
  }, [])

  const confirmNewWorkspace = useCallback((customName?: string) => {
    setShowNewWsDialog(false)
    const name = customName?.trim() || `Workspace ${workspaces.length + 1}`
    const ws = createWorkspace(name)
    const pane: PaneInfo = { id: ws.activePaneId, ptyId: null, title: 'PowerShell', cwd: '', type: 'terminal' }
    setPanes(prev => new Map(prev).set(pane.id, pane))
    setWorkspaces(prev => [...prev, ws])
    setActiveWorkspaceId(ws.id)
  }, [workspaces])

  const closeWorkspace = useCallback((id: number) => {
    setWorkspaces(prev => {
      const filtered = prev.filter(w => w.id !== id)
      if (filtered.length === 0) return prev
      if (id === activeWorkspaceId) {
        setActiveWorkspaceId(filtered[filtered.length - 1].id)
      }
      return filtered
    })
  }, [activeWorkspaceId])

  // ─── 分屏 ───
  const splitPane = useCallback((direction: 'horizontal' | 'vertical') => {
    const paneId = nextPaneId++
    const newPane: PaneInfo = { id: paneId, ptyId: null, title: 'PowerShell', cwd: '', type: 'terminal' }
    setPanes(prev => new Map(prev).set(paneId, newPane))

    setWorkspaces(prev => prev.map(ws => {
      if (ws.id !== activeWorkspaceId) return ws
      return { ...ws, splits: splitNodeAt(ws.splits, ws.activePaneId, direction, paneId), activePaneId: paneId }
    }))
  }, [activeWorkspaceId])

  // 从指定 pane 分屏（用于 PaneHeader 按钮）
  const splitPaneFrom = useCallback((sourcePaneId: number, direction: 'horizontal' | 'vertical') => {
    const paneId = nextPaneId++
    const newPane: PaneInfo = { id: paneId, ptyId: null, title: 'PowerShell', cwd: '', type: 'terminal' }
    setPanes(prev => new Map(prev).set(paneId, newPane))
    setWorkspaces(prev => prev.map(ws => {
      if (ws.id !== activeWorkspaceId) return ws
      return { ...ws, splits: splitNodeAt(ws.splits, sourcePaneId, direction, paneId), activePaneId: paneId }
    }))
  }, [activeWorkspaceId])

  // 关闭指定 pane（如果是最后一个则不允许关闭）
  const closePaneById = useCallback((paneId: number) => {
    // 显式杀掉 PTY（TerminalPane unmount 时不再自动 kill）
    const pane = panes.get(paneId)
    if (pane?.ptyId != null) {
      try { window.ttmux.pty.kill(pane.ptyId) } catch {}
    }
    setWorkspaces(prev => prev.map(ws => {
      if (ws.id !== activeWorkspaceId) return ws
      const result = removeLeaf(ws.splits, paneId)
      if (!result) return ws  // 只剩一个 pane 时拒绝关闭
      const newActiveId = ws.activePaneId === paneId ? findFirstLeaf(result) : ws.activePaneId
      return { ...ws, splits: result, activePaneId: newActiveId ?? ws.activePaneId }
    }))
    setPanes(prev => {
      const next = new Map(prev)
      next.delete(paneId)
      return next
    })
  }, [activeWorkspaceId])

  // 把 pane 转为终端（替换 browser pane）
  const convertToTerminal = useCallback((paneId: number) => {
    setPanes(prev => {
      const next = new Map(prev)
      const p = next.get(paneId)
      if (p) next.set(paneId, { ...p, type: 'terminal', url: undefined, ptyId: null, title: 'PowerShell' })
      return next
    })
  }, [])

  // ─── 自动打开浏览器分屏（OAuth/localhost）───
  const openBrowserPane = useCallback((sourcePaneId: number, url: string) => {
    // 查找当前工作区是否已有浏览器 pane
    const existingBrowserPane = Array.from(panes.values()).find(p => p.type === 'browser')
    if (existingBrowserPane) {
      // 更新现有浏览器的 URL
      setPanes(prev => {
        const next = new Map(prev)
        const p = next.get(existingBrowserPane.id)
        if (p) next.set(p.id, { ...p, url })
        return next
      })
      return
    }

    // 没有浏览器 pane → 在源 pane 右侧创建一个
    const paneId = nextPaneId++
    const browserPane: PaneInfo = {
      id: paneId,
      ptyId: null,
      title: 'Browser',
      cwd: '',
      type: 'browser',
      url,
    }
    setPanes(prev => new Map(prev).set(paneId, browserPane))
    setWorkspaces(prev => prev.map(ws => {
      if (ws.id !== activeWorkspaceId) return ws
      return { ...ws, splits: splitNodeAt(ws.splits, sourcePaneId, 'horizontal', paneId) }
    }))
  }, [activeWorkspaceId, panes])

  // 手动打开浏览器（PaneHeader 🌐 按钮）
  const openBrowserManually = useCallback((sourcePaneId: number) => {
    openBrowserPane(sourcePaneId, 'about:blank')
  }, [openBrowserPane])

  // ─── 通知 ───
  const addNotification = useCallback((workspaceId: number, paneId: number, title: string, body: string, agent?: string) => {
    const notif: Notification = {
      id: nextNotifId++,
      workspaceId, paneId, title, body,
      timestamp: Date.now(),
      read: false,
      agent,
    }
    setNotifications(prev => [notif, ...prev])
    setWorkspaces(prev => prev.map(ws =>
      ws.id === workspaceId ? { ...ws, unread: true, notification: body } : ws
    ))
    // 触发系统 Toast
    window.ttmux?.notify?.toast(title, body)
  }, [])

  // ─── 切换右侧面板 ───
  const toggleRightPane = useCallback((type: RightPaneType) => {
    setRightPaneType(prev => prev === type ? null : type)
  }, [])

  // ─── 快捷键 ───
  useHotkeys({
    'ctrl+shift+t': addWorkspace,
    'ctrl+shift+d': () => splitPane('horizontal'),
    'ctrl+shift+e': () => splitPane('vertical'),
    'ctrl+shift+b': () => setSidebarVisible(v => !v),
    'ctrl+shift+i': () => setNotifPanelOpen(v => !v),
    'ctrl+shift+w': () => closeWorkspace(activeWorkspaceId),
    'ctrl+shift+f': () => toggleRightPane('files'),
    'ctrl+shift+g': () => toggleRightPane('diff'),
    'ctrl+shift+v': () => toggleRightPane('vault'),
    'ctrl+shift+p': () => setPaletteOpen(true),
    'ctrl+,': () => setSettingsOpen(true),
    'ctrl+w': () => setShowWsSwitcher(true),
    'ctrl+1': () => workspaces[0] && setActiveWorkspaceId(workspaces[0].id),
    'ctrl+2': () => workspaces[1] && setActiveWorkspaceId(workspaces[1].id),
    'ctrl+3': () => workspaces[2] && setActiveWorkspaceId(workspaces[2].id),
    'ctrl+4': () => workspaces[3] && setActiveWorkspaceId(workspaces[3].id),
  })

  // ─── 文件选择 → 自动切到 preview（延迟 300ms，避免双击时抢先切换面板导致 onDoubleClick 失效）───
  const fileSelectTimerRef = useRef<any>(null)
  const handleFileSelect = useCallback((path: string) => {
    setSelectedFile(path)
    if (fileSelectTimerRef.current) clearTimeout(fileSelectTimerRef.current)
    fileSelectTimerRef.current = setTimeout(() => {
      setRightPaneType('preview')
    }, 300)
  }, [])

  // ─── 双击 Vault 会话 → 新开/复用 workspace + 销毁重建 PTY + 恢复会话 ───
  const handleResumeSession = useCallback((session: any) => {
    if (!session?.cwd || !session?.sessionId) return
    const folder: string = session.cwd
    const sessionId: string = session.sessionId
    // 优先用会话自身的 agentVariant，回退到 defaultAgent
    const cmdName: string = session.agentVariant || defaultAgent
    const resumeCmd = `${cmdName} --resume ${sessionId}`

    const currentCwd = activeWorkspace?.cwd || ''
    const isSameFolder = currentCwd && folder.replace(/[\\/]+$/, '').toLowerCase() === currentCwd.replace(/[\\/]+$/, '').toLowerCase()
    // 如果当前 workspace 没有 cwd（空白状态），直接复用当前 workspace
    const reuseCurrentWs = !currentCwd || isSameFolder

    if (reuseCurrentWs) {
      // 复用当前 workspace：销毁重建 PTY，干净地执行恢复
      const wsId = activeWorkspaceId
      const currentPaneId = activeWorkspace.activePaneId
      setWorkspaces(prev => prev.map(ws => ws.id === wsId ? { ...ws, cwd: folder, name: folder.split(/[\\/]/).pop() || ws.name } : ws))
      setRightPaneType('files')

      // 构建 initCmd：如果不同目录需要先 cd
      const isWindows = navigator.platform.toLowerCase().includes('win')
      const cdPrefix = (!isSameFolder && folder) ? (isWindows ? `cd /d "${folder}" && ` : `cd "${folder}" && `) : ''
      const initCmd = `${cdPrefix}${resumeCmd}`

      // 派发 reset-pty 事件 → TerminalPane 会 kill 旧 PTY → 清屏 → 创建新 PTY → 自动执行 initCmd
      window.dispatchEvent(new CustomEvent('ttmux:reset-pty', {
        detail: { paneId: currentPaneId, cwd: folder, initCmd }
      }))

      // 延迟 rescan 让 ClaudeUsageBar 刷新
      setTimeout(() => {
        try { window.ttmux?.claude?.bind(currentPaneId, folder) } catch {}
      }, 2000)
    } else {
      // 不同目录且当前 workspace 已有内容：新开 workspace
      const wsName = folder.split(/[\\/]/).pop() || `Workspace ${workspaces.length + 1}`
      const ws = createWorkspace(wsName)
      const pane: PaneInfo = { id: ws.activePaneId, ptyId: null, title: 'PowerShell', cwd: folder, type: 'terminal' }
      setPanes(prev => new Map(prev).set(pane.id, pane))
      setWorkspaces(prev => [...prev, { ...ws, cwd: folder }])
      setActiveWorkspaceId(ws.id)
      setRightPaneType('files')

      // 监听新 pane 的 PTY 就绪事件，就绪后写入恢复命令
      const targetPaneId = ws.activePaneId

      const onPtyReady = (e: Event) => {
        const detail = (e as CustomEvent).detail
        if (detail?.paneId !== targetPaneId) return
        window.removeEventListener('ttmux:pty-ready', onPtyReady)
        // PTY 刚创建完毕且 cwd 已是目标目录，直接写入 resume 命令
        if (detail.ptyId != null) {
          setTimeout(() => {
            try { window.ttmux.pty.write(detail.ptyId, `${resumeCmd}\r`) } catch {}
            setTimeout(() => {
              try { window.ttmux?.claude?.bind(targetPaneId, folder) } catch {}
            }, 2000)
          }, 200)
        }
      }
      window.addEventListener('ttmux:pty-ready', onPtyReady)

      // 超时清理（5s）
      setTimeout(() => {
        window.removeEventListener('ttmux:pty-ready', onPtyReady)
      }, 5000)
    }
    try { (window as any).ttmux?.recent?.add?.(folder) } catch {}
  }, [activeWorkspaceId, workspaces, panes, defaultAgent, activeWorkspace])

  // ─── 监听应用菜单事件（来自主进程 File/Edit/View 菜单）───
  useEffect(() => {
    const menu: any = (window as any).ttmux?.menu
    if (!menu?.on) return
    const offs: Array<() => void> = []
    offs.push(menu.on('menu:new-workspace', () => addWorkspace()))
    offs.push(menu.on('menu:open-folder', (folder: string) => {
      // 切换当前工作区 cwd + cd + 打开文件树
      const wsId = activeWorkspaceId
      setWorkspaces(prev => prev.map(ws => ws.id === wsId ? { ...ws, cwd: folder, name: folder.split(/[\\/]/).pop() || ws.name } : ws))
      setRightPaneType('files')
      const ws = workspaces.find(w => w.id === wsId)
      if (ws) {
        const pane = panes.get(ws.activePaneId)
        if (pane?.ptyId != null) {
          const isWindows = navigator.platform.toLowerCase().includes('win')
          const cdCmd = isWindows ? `cd /d "${folder}"\r` : `cd "${folder}"\r`
          window.ttmux?.pty?.write(pane.ptyId, cdCmd)
        }
      }
      try { (window as any).ttmux?.recent?.add?.(folder) } catch {}
    }))
    // Open Recent：销毁重建 PTY + cd 到目录 + 运行默认 agent -c 自动恢复对话
    offs.push(menu.on('menu:open-recent', (folder: string) => {
      const wsId = activeWorkspaceId
      setWorkspaces(prev => prev.map(ws => ws.id === wsId ? { ...ws, cwd: folder, name: folder.split(/[\\/]/).pop() || ws.name } : ws))
      setRightPaneType('files')
      const ws = workspaces.find(w => w.id === wsId)
      if (ws) {
        window.dispatchEvent(new CustomEvent('ttmux:reset-pty', {
          detail: { paneId: ws.activePaneId, cwd: folder, initCmd: `${defaultAgent} -c` }
        }))
      }
      try { (window as any).ttmux?.recent?.add?.(folder) } catch {}
    }))
    offs.push(menu.on('menu:split-horizontal', () => splitPane('horizontal')))
    offs.push(menu.on('menu:split-vertical', () => splitPane('vertical')))
    offs.push(menu.on('menu:settings', () => setSettingsOpen(true)))
    offs.push(menu.on('menu:command-palette', () => setPaletteOpen(true)))
    offs.push(menu.on('menu:toggle-sidebar', () => setSidebarVisible(v => !v)))
    offs.push(menu.on('menu:toggle-files', () => toggleRightPane('files')))
    offs.push(menu.on('menu:toggle-diff', () => toggleRightPane('diff')))
    offs.push(menu.on('menu:toggle-vault', () => toggleRightPane('vault')))
    return () => { offs.forEach(fn => { try { fn() } catch {} }) }
  }, [activeWorkspaceId, addWorkspace, splitPane, workspaces, panes, defaultAgent])

  return (
    <ThemeContext.Provider value={{ theme: currentTheme, setTheme: handleSetTheme }}>
    <div className="h-full flex flex-col bg-term-bg text-text-primary">
      <TitleBar onSearch={() => setPaletteOpen(true)} />

      <div className="flex-1 flex overflow-hidden">
        {sidebarVisible && (
          <Sidebar
            workspaces={workspaces}
            activeId={activeWorkspaceId}
            onSelect={(id) => {
              setActiveWorkspaceId(id)
              setWorkspaces(prev => prev.map(ws => ws.id === id ? { ...ws, unread: false } : ws))
            }}
            onAdd={addWorkspace}
            onClose={closeWorkspace}
            onRename={(id, name) => {
              setWorkspaces(prev => prev.map(ws => ws.id === id ? { ...ws, name } : ws))
            }}
            onChangeCwd={(id, cwd) => {
              setWorkspaces(prev => prev.map(ws => ws.id === id ? { ...ws, cwd } : ws))
              // 自动打开文件树
              setRightPaneType('files')
              // 加入 Recent
              try { (window as any).ttmux?.recent?.add?.(cwd) } catch {}
              // 通过 PTY 写入 cd 命令切换目录（兼容 cmd / PowerShell / bash）
              const ws = workspaces.find(w => w.id === id)
              if (ws) {
                const pane = panes.get(ws.activePaneId)
                if (pane?.ptyId !== null && pane?.ptyId !== undefined) {
                  // cmd 需要 /d 才能跨盘；PowerShell 和 bash 都接受 cd /d (PowerShell 会忽略 /d 但能 cd)
                  // 最稳健做法：先用反引号包裹 /d，PowerShell 会当成参数；或者分两步
                  // 直接用 `cd /d "path"` 在 cmd 中工作；PowerShell 中等价于 Set-Location 也支持
                  // 为兼容 PowerShell，用 Push-Location 或先切盘符
                  // 简单稳妥：发送 `Set-Location -LiteralPath "..."` 太长。改用最通用的方案：
                  // cmd:  cd /d "D:\path"
                  // pwsh: cd "D:\path"  (能切盘符)
                  // 检测当前 shell 不易，直接用 cmd 的 /d 写法（pwsh 中 /d 会报警告但仍 cd 成功）
                  const isWindows = navigator.platform.toLowerCase().includes('win')
                  const cdCmd = isWindows
                    ? `cd /d "${cwd}"\r`
                    : `cd "${cwd}"\r`
                  window.ttmux?.pty?.write(pane.ptyId, cdCmd)
                }
              }
            }}
            onSettings={() => setSettingsOpen(true)}
            notifications={notifications}
          />
        )}

        {/* Center Panel: Files / Diff / Preview */}
        <RightPanel
          visible={rightPaneType !== null}
          type={rightPaneType}
          cwd={activeWorkspace.cwd || ''}
          selectedFile={selectedFile}
          onSelectFile={handleFileSelect}
          onChangeType={setRightPaneType}
          onClearSelectedFile={() => setSelectedFile('')}
          onFileInsert={(path) => {
            // 双击插入 → 取消单击触发的预览切换
            if (fileSelectTimerRef.current) {
              clearTimeout(fileSelectTimerRef.current)
              fileSelectTimerRef.current = null
            }
            const pane = panes.get(activeWorkspace.activePaneId)
            if (pane?.ptyId !== null && pane?.ptyId !== undefined) {
              // 用相对路径（相对 workspace cwd），更简洁
              const cwd = activeWorkspace.cwd || ''
              let displayPath = path
              if (cwd && path.toLowerCase().startsWith(cwd.toLowerCase())) {
                displayPath = path.slice(cwd.length).replace(/^[\\/]/, '')
              }
              const text = displayPath.includes(' ') ? `"${displayPath}"` : displayPath
              window.ttmux?.pty?.write(pane.ptyId, text)
            }
          }}
          onResumeSession={handleResumeSession}
        />

        <div className="flex-1 h-full overflow-hidden relative">
          {workspaces.map(ws => {
            const isActive = ws.id === activeWorkspaceId
            const isReady = isActive || initializedWsIds.has(ws.id)
            return (
            <div
              key={ws.id}
              className="absolute inset-0 overflow-hidden"
              style={{ display: isReady ? 'flex' : 'none', zIndex: isActive ? 10 : 0, pointerEvents: isActive ? 'auto' : 'none' }}
            >
              <SplitContainer
                node={ws.splits}
                panes={panes}
                activePaneId={ws.activePaneId}
                onFocus={(paneId) => {
                  setWorkspaces(prev => prev.map(w =>
                    w.id === ws.id ? { ...w, activePaneId: paneId } : w
                  ))
                }}
                onNotification={(paneId, title, body, agent) => {
                  addNotification(ws.id, paneId, title, body, agent)
                }}
                onUrlDetected={(paneId, url, reason) => {
                  if (ws.id === activeWorkspaceId) openBrowserPane(paneId, url)
                }}
                onOpenBrowser={(paneId) => {
                  if (ws.id === activeWorkspaceId) openBrowserManually(paneId)
                }}
                onSplitPane={(paneId, dir) => {
                  if (ws.id === activeWorkspaceId) splitPaneFrom(paneId, dir)
                }}
                onClosePane={(paneId) => {
                  if (ws.id === activeWorkspaceId) closePaneById(paneId)
                }}
                onConvertToTerminal={(paneId) => {
                  if (ws.id === activeWorkspaceId) convertToTerminal(paneId)
                }}
                isSinglePane={countLeaves(ws.splits) <= 1}
              />
            </div>
            )
          })}
        </div>

        {notifPanelOpen && (
          <NotificationPanel
            notifications={notifications}
            onClose={() => setNotifPanelOpen(false)}
            onMarkRead={(id) => {
              setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n))
            }}
            onJump={(workspaceId, paneId) => {
              setActiveWorkspaceId(workspaceId)
              setWorkspaces(prev => prev.map(ws =>
                ws.id === workspaceId ? { ...ws, activePaneId: paneId, unread: false } : ws
              ))
              setNotifPanelOpen(false)
            }}
          />
        )}
      </div>

      {/* Claude 用量状态栏 */}
      <ClaudeUsageBar
        paneId={activeWorkspace.activePaneId}
        cwd={activeWorkspace.cwd || ''}
      />

      {/* 命令面板 */}
      {paletteOpen && (
        <CommandPalette
          onClose={() => setPaletteOpen(false)}
          actions={[
            { id: 'new-ws', label: 'New Workspace', shortcut: 'Ctrl+Shift+T', run: addWorkspace },
            { id: 'split-h', label: 'Split Horizontal', shortcut: 'Ctrl+Shift+D', run: () => splitPane('horizontal') },
            { id: 'split-v', label: 'Split Vertical', shortcut: 'Ctrl+Shift+E', run: () => splitPane('vertical') },
            { id: 'files', label: 'Toggle File Tree', shortcut: 'Ctrl+Shift+F', run: () => toggleRightPane('files') },
            { id: 'diff', label: 'Toggle Diff View', shortcut: 'Ctrl+Shift+G', run: () => toggleRightPane('diff') },
            { id: 'vault', label: 'Toggle Vault (Sessions)', shortcut: 'Ctrl+Shift+V', run: () => toggleRightPane('vault') },
            { id: 'notif', label: 'Toggle Notifications', shortcut: 'Ctrl+Shift+I', run: () => setNotifPanelOpen(v => !v) },
            { id: 'settings', label: 'Open Settings', shortcut: 'Ctrl+,', run: () => setSettingsOpen(true) },
          ]}
        />
      )}

      {/* 设置面板 */}
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}

      {/* 新建 Workspace 命名弹窗 */}
      {showNewWsDialog && (
        <NewWorkspaceDialog
          defaultName={`Workspace ${workspaces.length + 1}`}
          onConfirm={confirmNewWorkspace}
          onCancel={() => setShowNewWsDialog(false)}
        />
      )}

      {/* Workspace 快捷切换面板 */}
      {showWsSwitcher && (
        <WorkspaceSwitcher
          workspaces={workspaces}
          activeId={activeWorkspaceId}
          onSelect={(id) => { setActiveWorkspaceId(id); setShowWsSwitcher(false) }}
          onClose={() => setShowWsSwitcher(false)}
        />
      )}
    </div>
    </ThemeContext.Provider>
  )
}

function createWorkspace(name: string, uuid?: string): Workspace {
  const id = nextWorkspaceId++
  const paneId = nextPaneId++
  return { id, uuid: uuid || crypto.randomUUID(), name, splits: { type: 'leaf', paneId }, activePaneId: paneId, unread: false }
}

function collectLeafPaneIds(node: SplitNode): number[] {
  if (node.type === 'leaf') return [node.paneId]
  return [...collectLeafPaneIds(node.first), ...collectLeafPaneIds(node.second)]
}

function splitNodeAt(node: SplitNode, targetPaneId: number, direction: 'horizontal' | 'vertical', newPaneId: number): SplitNode {
  let found = false
  function walk(n: SplitNode): SplitNode {
    if (found) return n
    if (n.type === 'leaf') {
      if (n.paneId === targetPaneId) {
        found = true
        return {
          type: 'split', direction, ratio: 0.5,
          first: { type: 'leaf', paneId: targetPaneId },
          second: { type: 'leaf', paneId: newPaneId },
        }
      }
      return n
    }
    const first = walk(n.first)
    const second = walk(n.second)
    if (first === n.first && second === n.second) return n
    return { ...n, first, second }
  }
  return walk(node)
}

// 从布局树中移除指定 leaf；如果是根 leaf 则返回 null（不允许）
function removeLeaf(node: SplitNode, paneId: number): SplitNode | null {
  if (node.type === 'leaf') {
    return node.paneId === paneId ? null : node
  }
  const first = removeLeaf(node.first, paneId)
  const second = removeLeaf(node.second, paneId)
  // 一个子树被删 → 用另一个子树替代当前 split
  if (first === null && second !== null) return second
  if (second === null && first !== null) return first
  if (first === null && second === null) return null
  return { ...node, first: first!, second: second! }
}

function findFirstLeaf(node: SplitNode): number | null {
  if (node.type === 'leaf') return node.paneId
  return findFirstLeaf(node.first) ?? findFirstLeaf(node.second)
}

function countLeaves(node: SplitNode): number {
  if (node.type === 'leaf') return 1
  return countLeaves(node.first) + countLeaves(node.second)
}

// Sanitize a restored split tree: remove duplicate pane IDs (keep first occurrence only)
function sanitizeSplitTree(node: SplitNode): SplitNode {
  const seen = new Set<number>()
  function walk(n: SplitNode): SplitNode | null {
    if (n.type === 'leaf') {
      if (seen.has(n.paneId)) return null // duplicate → prune
      seen.add(n.paneId)
      return n
    }
    const first = walk(n.first)
    const second = walk(n.second)
    if (first === null && second === null) return null
    if (first === null) return second
    if (second === null) return first
    return { ...n, first, second }
  }
  return walk(node) || { type: 'leaf', paneId: node.type === 'leaf' ? node.paneId : findFirstLeaf(node)! }
}
