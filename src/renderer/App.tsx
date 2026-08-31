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
    agentVariant?: string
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
  /**
   * V6-2：滚动缓冲的持久化键。
   * 形如 `<workspaceUuid>-<序号>` —— 不能用 paneId，因为它是进程内自增的，
   * 重启后会重新分配，用旧 paneId 匹配缓冲必然错位。
   */
  bufferKey?: string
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
  // V6-4：供 Ctrl+K 在闭包外读取最新通知列表
  const notificationsRef = useRef(notifications)
  useEffect(() => { notificationsRef.current = notifications }, [notifications])
  const [notifPanelOpen, setNotifPanelOpen] = useState(false)
  const [panes, setPanes] = useState<Map<number, PaneInfo>>(new Map([[initialPane.id, initialPane]]))
  // V6-2：供缓冲落盘的定时器在闭包外读取最新 panes（避免把 panes 放进 effect 依赖导致反复重建定时器）
  const panesRef = useRef(panes)
  useEffect(() => { panesRef.current = panes }, [panes])
  // V6-4：pane 级未读标记（哪个 pane 里的 agent 在等你）
  const [unreadPanes, setUnreadPanes] = useState<Set<number>>(new Set())
  const unreadPanesRef = useRef(unreadPanes)
  useEffect(() => { unreadPanesRef.current = unreadPanes }, [unreadPanes])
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
        leafIds.forEach((pid, idx) => {
          if (!restoredPanes.has(pid)) {
            restoredPanes.set(pid, {
              id: pid, ptyId: null, title: 'PowerShell', cwd: saved.cwd || '', type: 'terminal',
              // V6-2：按 uuid + 布局序号生成稳定键，重启后能对上同一个 pane 的历史输出
              bufferKey: makeBufferKey(ws.uuid, idx),
            })
          }
        })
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
  // Socket API 的 handler 在闭包外读取当前活动工作区
  const activeWorkspaceIdRef = useRef(activeWorkspaceId)
  useEffect(() => { activeWorkspaceIdRef.current = activeWorkspaceId }, [activeWorkspaceId])

  // ─── V6-2：滚动缓冲定期落盘 + 退出前 flush ───
  // 让"关闭 ttmux 后重启，终端历史仍在"真正成立（此前只存了 cwd 与布局）。
  useEffect(() => {
    const api = (window as any).ttmux
    if (!api?.session?.saveBuffer) return

    const flushAll = () => {
      // TerminalPane 把各自的 serialize 结果挂在这个全局表上（见 TerminalPane 的 exportBuffer）
      const table = (window as any).__ttmuxBuffers as Map<number, () => string> | undefined
      if (!table || table.size === 0) return
      const paneMap = panesRef.current
      for (const [paneId, getContent] of table) {
        const info = paneMap.get(paneId)
        if (!info?.bufferKey) continue
        try {
          const content = getContent()
          if (content) api.session.saveBuffer(info.bufferKey, content)
        } catch {}
      }
    }

    // 30s 周期落盘：足够降低丢失窗口，又不至于频繁写盘
    const timer = setInterval(flushAll, 30000)
    // 退出前再存一次（beforeunload 里同步发起 invoke，主进程侧是同步写文件）
    const onBeforeUnload = () => flushAll()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      clearInterval(timer)
      window.removeEventListener('beforeunload', onBeforeUnload)
      flushAll()
    }
  }, [])

  // 清理不再属于任何 workspace 的孤儿缓冲（会话恢复完成后执行一次）
  useEffect(() => {
    if (!sessionLoaded) return
    const api = (window as any).ttmux
    if (!api?.session?.pruneBuffers) return
    const keys: string[] = []
    for (const info of panesRef.current.values()) {
      if (info.bufferKey) keys.push(info.bufferKey)
    }
    try { api.session.pruneBuffers(keys) } catch {}
  }, [sessionLoaded])

  // ─── B5：悬浮球迷你面板点击会话 → 切到该 pane 所属 workspace 并聚焦 ───
  useEffect(() => {
    const api = (window as any).ttmux
    if (!api?.onFocusPane) return
    const unsub = api.onFocusPane((paneId: number) => {
      const list = workspacesRef.current
      const target = list.find(ws => collectLeafPaneIds(ws.splits).includes(paneId))
      if (!target) return
      setActiveWorkspaceId(target.id)
      setWorkspaces(prev => prev.map(ws =>
        ws.id === target.id ? { ...ws, activePaneId: paneId } : ws
      ))
    })
    return () => { try { unsub?.() } catch {} }
  }, [])

  // ─── T5：git 分支回传（Sidebar 的 ws.gitBranch 此前无任何赋值处，是死 UI）───
  // 直接用已有的 fs:gitBranch IPC，而非依赖 claudeMonitor 的 hook 数据
  //（后者只在 agent 运行时才有值，agent 未启动时分支就不显示了）
  useEffect(() => {
    if (!window.ttmux?.fs?.gitBranch) return
    let cancelled = false

    const syncBranches = async () => {
      const list = workspacesRef.current
      const updates: Array<{ wsId: number; branch: string }> = []
      for (const ws of list) {
        if (!ws.cwd) continue
        try {
          const branch = await window.ttmux.fs.gitBranch(ws.cwd)
          // 非 git 仓库返回空串；与当前值不同才记录，避免无意义 re-render
          if (!cancelled && (branch || '') !== (ws.gitBranch || '')) {
            updates.push({ wsId: ws.id, branch: branch || '' })
          }
        } catch {}
      }
      if (cancelled || updates.length === 0) return
      setWorkspaces(prev => prev.map(ws => {
        const hit = updates.find(u => u.wsId === ws.id)
        return hit ? { ...ws, gitBranch: hit.branch || undefined } : ws
      }))
    }

    syncBranches()
    // 5s 轮询：用户 git checkout 后侧栏能自动跟上（fs:gitBranch 有 3s 超时保护）
    const timer = setInterval(syncBranches, 5000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [])

  const tryResumeWs = useCallback(async (paneId: number) => {
    const ptyId = readyPtysRef.current.get(paneId)
    if (ptyId == null) return
    const ws = workspacesRef.current.find(w => collectLeafPaneIds(w.splits).includes(paneId))
    if (!ws?.lastSession?.sessionId || !ws.cwd) return
    if (resumedWsRef.current.has(ws.id)) return
    resumedWsRef.current.add(ws.id)

    // 确定 agent 命令名 — 根据 lastSession 的 agentVariant 或 defaultAgent
    const agentVariant = (ws.lastSession as any)?.agentVariant || defaultAgent
    const isCodex = agentVariant.includes('codex')

    // 幂等检测：检查对应 agent 是否已在运行
    try {
      const processName = isCodex ? 'codex' : 'claude'
      const isRunning = await window.ttmux.pty.isProcessRunning(ptyId, processName)
      if (isRunning) return
    } catch {}

    // 等待 shell 就绪（PowerShell 初始化需要时间）
    await new Promise(r => setTimeout(r, 800))

    // cd + resume
    const isWindows = navigator.platform.toLowerCase().includes('win')
    const cdCmd = isWindows ? `cd /d "${ws.cwd}"\r` : `cd "${ws.cwd}"\r`
    window.ttmux.pty.write(ptyId, cdCmd)
    setTimeout(() => {
      const resumeCmd = `${agentVariant} --resume ${ws.lastSession!.sessionId}\r`
      window.ttmux.pty.write(ptyId, resumeCmd)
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
    const pane: PaneInfo = {
      id: ws.activePaneId, ptyId: null, title: 'PowerShell', cwd: '', type: 'terminal',
      bufferKey: makeBufferKey(ws.uuid, 0),
    }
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

  // ─── V6-2：布局变化后同步各 pane 的 bufferKey ───
  // 分屏/关闭 pane 都会改变 leaf 的顺序，key 必须按当前布局重算，
  // 否则新增 pane 没有 key（不持久化），或不同 pane 抢用同一个 key。
  useEffect(() => {
    const assignments = new Map<number, string>()
    for (const ws of workspaces) {
      collectLeafPaneIds(ws.splits).forEach((pid, idx) => {
        assignments.set(pid, makeBufferKey(ws.uuid, idx))
      })
    }
    if (assignments.size === 0) return
    setPanes(prev => {
      let changed = false
      const next = new Map(prev)
      for (const [pid, key] of assignments) {
        const info = next.get(pid)
        if (info && info.bufferKey !== key) {
          next.set(pid, { ...info, bufferKey: key })
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [workspaces])

  // T4：拖拽分隔条调整分屏比例（session 持久化由 workspaces 变化的 effect 自动处理）
  const updateSplitRatio = useCallback((wsId: number, path: string, ratio: number) => {
    setWorkspaces(prev => prev.map(ws =>
      ws.id === wsId ? { ...ws, splits: setRatioAtPath(ws.splits, path, ratio) } : ws
    ))
  }, [])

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
    // V6-4：pane 级未读标记（对齐 cmux 的通知环）。
    // 原先只有 workspace 级 unread，分屏后无法看出是哪个 pane 在等你。
    setUnreadPanes(prev => {
      if (prev.has(paneId)) return prev
      const next = new Set(prev)
      next.add(paneId)
      return next
    })
    // 触发系统 Toast
    window.ttmux?.notify?.toast(title, body)
  }, [])

  // V6-4：Ctrl+K 跳到最近一个未读 pane
  const jumpToNextUnread = useCallback(() => {
    if (unreadPanesRef.current.size === 0) return
    // 从通知列表里找最新的、且仍标记未读的 pane
    const target = notificationsRef.current.find(n => unreadPanesRef.current.has(n.paneId))
    const paneId = target?.paneId ?? Array.from(unreadPanesRef.current)[0]
    if (paneId == null) return
    const ws = workspacesRef.current.find(w => collectLeafPaneIds(w.splits).includes(paneId))
    if (!ws) {
      // pane 已不存在（workspace 被关掉），清掉这个残留标记
      setUnreadPanes(prev => {
        const next = new Set(prev)
        next.delete(paneId)
        return next
      })
      return
    }
    setActiveWorkspaceId(ws.id)
    setWorkspaces(prev => prev.map(w =>
      w.id === ws.id ? { ...w, activePaneId: paneId, unread: false } : w
    ))
    setUnreadPanes(prev => {
      const next = new Set(prev)
      next.delete(paneId)
      return next
    })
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
    'ctrl+shift+g': () => toggleRightPane('git'),
    'ctrl+shift+v': () => toggleRightPane('vault'),
    'ctrl+shift+k': () => toggleRightPane('kanban'),
    'ctrl+shift+u': () => toggleRightPane('usage'),
    'ctrl+shift+m': () => toggleRightPane('memory'),
    'ctrl+shift+l': () => toggleRightPane('prompts'),
    'ctrl+shift+p': () => setPaletteOpen(true),
    // V6-4：跳到最近一个未读 pane（Next unread）。
    // 键位选择说明：Ctrl+K 是 bash/readline 的"删除到行尾"，不能全局拦截；
    // Ctrl+Shift+K 已被 kanban 面板占用（同一对象里重复键会静默覆盖）；
    // 故用 Ctrl+Shift+N。
    'ctrl+shift+n': jumpToNextUnread,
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

  // ─── Socket API 请求处理（外部 CLI / ServerSync 等通过命名管道调用）───
  //
  // 重要：改造前 preload 暴露了 ttmux.socket.onRequest、global.d.ts 也有类型声明，
  // 但**渲染端从未订阅** —— 除 ping/info（主进程直接答）外，其余 7 个方法
  // 全部会在 askRenderer 的 5 秒超时后返回 null。整套 socket API 是死的。
  // 这里补上唯一的订阅方。
  useEffect(() => {
    const sock: any = (window as any).ttmux?.socket
    if (!sock?.onRequest) return

    /** 等指定 pane 的 PTY 就绪后再执行 —— 这正是外部调用方无法自行判断的信息 */
    const runWhenPtyReady = (paneId: number, cmd: string, timeoutMs = 10000): Promise<boolean> => {
      return new Promise((resolve) => {
        // 已就绪则直接写入。用 readyPtysRef 而非 panesRef：
        // 前者由 pty-ready 事件同步写入，后者依赖 React 渲染完成，
        // 而这里刚 setWorkspaces/setPanes、状态尚未提交。
        const readyPty = readyPtysRef.current.get(paneId)
        if (readyPty != null) {
          try { window.ttmux.pty.write(readyPty, `${cmd}\r`) } catch {}
          resolve(true)
          return
        }
        let done = false
        const onReady = (e: Event) => {
          const detail = (e as CustomEvent).detail
          if (detail?.paneId !== paneId) return
          done = true
          window.removeEventListener('ttmux:pty-ready', onReady)
          clearTimeout(timer)
          // 略等一下让 shell 打完首个提示符，否则命令会与 banner 混在一起
          setTimeout(() => {
            try { window.ttmux.pty.write(detail.ptyId, `${cmd}\r`) } catch {}
            resolve(true)
          }, 250)
        }
        window.addEventListener('ttmux:pty-ready', onReady)
        const timer = setTimeout(() => {
          if (done) return
          window.removeEventListener('ttmux:pty-ready', onReady)
          resolve(false)
        }, timeoutMs)
      })
    }

    /** 把主窗带到前台（外部调用方通常期望"点一下就看到"）*/
    const revealMain = () => {
      try { (window as any).ttmux?.window?.focus?.() } catch {}
    }

    const off = sock.onRequest(async (req: { id: number; action: string; params: any }) => {
      const { id, action, params } = req
      const reply = (result: any) => { try { sock.respond(id, result) } catch {} }

      try {
        switch (action) {
          case 'list_workspaces': {
            reply({
              workspaces: workspacesRef.current.map(w => ({
                workspaceId: `w-${w.id}`,
                name: w.name,
                cwd: w.cwd || '',
                paneCount: collectLeafPaneIds(w.splits).length,
                active: w.id === activeWorkspaceIdRef.current,
              })),
            })
            break
          }

          case 'new_workspace': {
            const name = (params?.name || '').trim() || `Workspace ${workspacesRef.current.length + 1}`
            const ws = createWorkspace(name)
            ws.cwd = params?.cwd || ''
            const pane: PaneInfo = {
              id: ws.activePaneId, ptyId: null, title: 'PowerShell',
              cwd: params?.cwd || '', type: 'terminal',
              bufferKey: makeBufferKey(ws.uuid, 0),
            }
            setPanes(prev => new Map(prev).set(pane.id, pane))
            setWorkspaces(prev => [...prev, ws])
            setActiveWorkspaceId(ws.id)
            reply({ workspaceId: `w-${ws.id}`, paneId: `p-${ws.activePaneId}`, name: ws.name })
            break
          }

          // ServerSync 请求新增：创建或复用工作区，并在 shell 就绪后执行命令。
          // 相比 new_workspace + 盲等 + send_keys 的组合，这里的关键价值是
          // "等 PTY 真的就绪再写入"，不再依赖固定延迟。
          case 'run_workspace': {
            const name = (params?.name || '').trim()
            if (!name) {
              reply({ error: { code: -32602, message: 'params.name is required' } })
              break
            }
            const cmd: string = params?.cmd || ''
            const cwd: string = params?.cwd || ''
            const reuse: boolean = params?.reuse === true

            const existing = reuse
              ? workspacesRef.current.find(w => w.name === name)
              : undefined

            if (existing) {
              setActiveWorkspaceId(existing.id)
              revealMain()
              const targetPane = existing.activePaneId
              let delivered = true
              if (cmd) delivered = await runWhenPtyReady(targetPane, cmd)
              reply({
                workspaceId: `w-${existing.id}`,
                paneId: `p-${targetPane}`,
                created: false,
                ...(cmd && !delivered ? { warning: 'pty not ready within timeout; command not sent' } : {}),
              })
              break
            }

            if (workspacesRef.current.length >= MAX_WORKSPACES) {
              reply({ error: { code: -32002, message: `workspace limit reached (${MAX_WORKSPACES})` } })
              break
            }

            const ws = createWorkspace(name)
            ws.cwd = cwd
            const pane: PaneInfo = {
              id: ws.activePaneId, ptyId: null, title: 'PowerShell',
              cwd, type: 'terminal', bufferKey: makeBufferKey(ws.uuid, 0),
            }
            setPanes(prev => new Map(prev).set(pane.id, pane))
            setWorkspaces(prev => [...prev, ws])
            setActiveWorkspaceId(ws.id)
            revealMain()

            let delivered = true
            if (cmd) delivered = await runWhenPtyReady(ws.activePaneId, cmd)
            reply({
              workspaceId: `w-${ws.id}`,
              paneId: `p-${ws.activePaneId}`,
              created: true,
              ...(cmd && !delivered ? { warning: 'pty not ready within timeout; command not sent' } : {}),
            })
            break
          }

          // ServerSync 请求新增：按名字切到已存在的工作区并置顶窗口
          case 'select_workspace': {
            const name = (params?.name || '').trim()
            if (!name) {
              reply({ error: { code: -32602, message: 'params.name is required' } })
              break
            }
            const ws = workspacesRef.current.find(w => w.name === name)
            if (!ws) {
              reply({ error: { code: -32003, message: `workspace not found: ${name}` } })
              break
            }
            setActiveWorkspaceId(ws.id)
            revealMain()
            reply({ workspaceId: `w-${ws.id}`, activated: true })
            break
          }

          case 'send_keys': {
            const keys: string = params?.keys ?? ''
            if (!keys) {
              reply({ error: { code: -32602, message: 'params.keys is required' } })
              break
            }
            // 支持可选定向：workspaceId / paneId 缺省时沿用"发到当前 active pane"
            let targetPaneId: number | null = null
            if (params?.paneId != null) {
              const n = parseInt(String(params.paneId).replace(/^p-/, ''), 10)
              if (!Number.isNaN(n)) targetPaneId = n
            } else if (params?.workspaceId != null) {
              const wid = parseInt(String(params.workspaceId).replace(/^w-/, ''), 10)
              const ws = workspacesRef.current.find(w => w.id === wid)
              if (!ws) {
                reply({ error: { code: -32003, message: `workspace not found: ${params.workspaceId}` } })
                break
              }
              targetPaneId = ws.activePaneId
            } else {
              const ws = workspacesRef.current.find(w => w.id === activeWorkspaceIdRef.current)
                || workspacesRef.current[0]
              targetPaneId = ws?.activePaneId ?? null
            }
            const info = targetPaneId != null ? panesRef.current.get(targetPaneId) : undefined
            // readyPtysRef 由 pty-ready 事件同步写入，比 panes 状态更及时
            const ptyId = (targetPaneId != null ? readyPtysRef.current.get(targetPaneId) : undefined)
              ?? info?.ptyId ?? null
            if (ptyId == null) {
              reply({ error: { code: -32004, message: 'target pane has no live pty' } })
              break
            }
            try { window.ttmux.pty.write(ptyId, keys) } catch {}
            reply({ ok: true, paneId: `p-${targetPaneId}` })
            break
          }

          case 'split': {
            const dir = params?.direction === 'vertical' ? 'vertical' : 'horizontal'
            splitPane(dir)
            reply({ ok: true })
            break
          }

          case 'open_browser': {
            const url: string = params?.url || ''
            if (!url) {
              reply({ error: { code: -32602, message: 'params.url is required' } })
              break
            }
            const ws = workspacesRef.current.find(w => w.id === activeWorkspaceIdRef.current)
            if (ws) openBrowserPane(ws.activePaneId, url)
            reply({ ok: true })
            break
          }

          case 'capture': {
            // 返回目标 pane 的当前终端内容（用于外部读取输出）
            const wsId = activeWorkspaceIdRef.current
            const ws = workspacesRef.current.find(w => w.id === wsId)
            const paneId = params?.paneId != null
              ? parseInt(String(params.paneId).replace(/^p-/, ''), 10)
              : ws?.activePaneId
            const table = (window as any).__ttmuxBuffers as Map<number, () => string> | undefined
            const getter = paneId != null ? table?.get(paneId) : undefined
            reply({ paneId: `p-${paneId}`, content: getter ? getter() : '' })
            break
          }

          default:
            reply({ error: { code: -32601, message: `Unknown action: ${action}` } })
        }
      } catch (e: any) {
        reply({ error: { code: -32000, message: e?.message || 'internal error' } })
      }
    })

    return () => { try { off?.() } catch {} }
  }, [splitPane, openBrowserPane])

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
    offs.push(menu.on('menu:toggle-diff', () => toggleRightPane('git')))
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
          activePaneId={activeWorkspace.activePaneId}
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
          onPromptInject={(text) => {
            // 注入 prompt 到当前活跃终端，支持模板变量替换
            const pane = panes.get(activeWorkspace.activePaneId)
            if (pane?.ptyId != null) {
              const resolved = text
                .replace(/\{\{cwd\}\}/g, activeWorkspace.cwd || '')
                .replace(/\{\{file\}\}/g, selectedFile || '')
              window.ttmux?.pty?.write(pane.ptyId, resolved)
            }
          }}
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
                  // V6-4：用户点进该 pane 视为已读，撤掉通知环
                  setUnreadPanes(prev => {
                    if (!prev.has(paneId)) return prev
                    const next = new Set(prev)
                    next.delete(paneId)
                    return next
                  })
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
                onRatioChange={(path, ratio) => updateSplitRatio(ws.id, path, ratio)}
                unreadPanes={unreadPanes}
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
        cwd={panes.get(activeWorkspace.activePaneId)?.cwd || activeWorkspace.cwd || ''}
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
            { id: 'git', label: 'Toggle Git Panel', shortcut: 'Ctrl+Shift+G', run: () => toggleRightPane('git') },
            { id: 'kanban', label: 'Toggle Kanban', shortcut: 'Ctrl+Shift+K', run: () => toggleRightPane('kanban') },
            { id: 'usage', label: 'Toggle Usage/Context Ledger', shortcut: 'Ctrl+Shift+U', run: () => toggleRightPane('usage') },
            { id: 'memory', label: 'Toggle Memory (CLAUDE.md)', shortcut: 'Ctrl+Shift+M', run: () => toggleRightPane('memory') },
            { id: 'prompts', label: 'Toggle Prompt Library', shortcut: 'Ctrl+Shift+L', run: () => toggleRightPane('prompts') },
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

/**
 * 工作区数量上限。
 * 每个工作区至少一个 PTY（node-pty 各占一个 conhost 进程），无节制创建会拖垮机器。
 * 外部 Socket API 可被脚本高频调用，必须有这道闸。
 */
const MAX_WORKSPACES = 32

function collectLeafPaneIds(node: SplitNode): number[] {
  if (node.type === 'leaf') return [node.paneId]
  return [...collectLeafPaneIds(node.first), ...collectLeafPaneIds(node.second)]
}

/**
 * V6-2：生成滚动缓冲的持久化键。
 * uuid 里的连字符是合法字符，但主进程只放行 [A-Za-z0-9_.-]，
 * 这里仍做一次清洗，避免异常 uuid 导致写盘被拒。
 */
function makeBufferKey(uuid: string, index: number): string {
  const safe = (uuid || 'ws').replace(/[^A-Za-z0-9_.-]/g, '')
  return `${safe}-${index}`
}

/**
 * T4：按路径更新指定 split 节点的 ratio。
 * path 由 SplitContainer 递归拼接：'' = 根，'f' = first 子树，'s' = second 子树。
 * 用路径而非节点 id，是为了不改动 SplitNode 类型与 session.json 持久化格式
 * （旧版本存的 layout 可以直接继续读）。
 */
function setRatioAtPath(node: SplitNode, path: string, ratio: number): SplitNode {
  if (node.type !== 'split') return node
  if (path === '') return { ...node, ratio }
  const head = path[0]
  const rest = path.slice(1)
  if (head === 'f') return { ...node, first: setRatioAtPath(node.first, rest, ratio) }
  if (head === 's') return { ...node, second: setRatioAtPath(node.second, rest, ratio) }
  return node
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
