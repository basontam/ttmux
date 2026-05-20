import React, { useEffect, useState } from 'react'
import SessionViewer from './SessionViewer'

interface VaultSession {
  agent: 'claude' | 'opencode' | 'codex' | 'gemini' | 'copilot' | 'other'
  agentDisplay: string
  agentVariant?: string
  sessionId: string
  filePath: string
  cwd: string
  title: string
  createdAt: number
  updatedAt: number
  messageCount: number
}

interface Props {
  cwd?: string
  onOpenSession?: (session: VaultSession) => void
  onResumeSession?: (session: VaultSession) => void
}

type ViewMode = 'agent' | 'folder'

const AGENT_COLORS: Record<string, string> = {
  claude: 'text-orange-400',
  opencode: 'text-cyan-400',
  codex: 'text-purple-400',
  gemini: 'text-blue-400',
  copilot: 'text-green-400',
  other: 'text-text-muted',
}

const AGENT_ICONS: Record<string, string> = {
  claude: '✶',
  opencode: '⬡',
  codex: '◆',
  gemini: '✦',
  copilot: '⬢',
  other: '●',
}

export default function VaultPane({ cwd, onOpenSession, onResumeSession }: Props) {
  const [sessions, setSessions] = useState<VaultSession[]>([])
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<ViewMode>('agent')
  const [thisFolderOnly, setThisFolderOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [viewingSession, setViewingSession] = useState<VaultSession | null>(null)
  const clickTimerRef = React.useRef<any>(null)

  function handleSessionClick(s: VaultSession) {
    // 延迟 250ms 判断是否为双击，避免单击打开预览遮住双击恢复
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
    }
    clickTimerRef.current = setTimeout(() => {
      setViewingSession(s)
      onOpenSession?.(s)
    }, 250)
  }

  function handleSessionDoubleClick(s: VaultSession) {
    // 取消单击的延迟预览
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
    }
    onResumeSession?.(s)
  }

  useEffect(() => {
    loadSessions()
  }, [])

  async function loadSessions() {
    setLoading(true)
    try {
      const list = await window.ttmux?.vault?.scan()
      setSessions(list || [])
    } catch (e: any) {
      console.error('Vault scan failed', e)
    } finally {
      setLoading(false)
    }
  }

  // 过滤
  let filtered = sessions
  if (thisFolderOnly && cwd) {
    const cwdLower = cwd.toLowerCase()
    filtered = filtered.filter(s => s.cwd && s.cwd.toLowerCase() === cwdLower)
  }
  if (search.trim()) {
    const q = search.toLowerCase()
    filtered = filtered.filter(s =>
      s.title.toLowerCase().includes(q) ||
      s.agentDisplay.toLowerCase().includes(q) ||
      s.cwd.toLowerCase().includes(q)
    )
  }

  // 分组
  const groups: Record<string, VaultSession[]> = {}
  if (viewMode === 'agent') {
    for (const s of filtered) {
      const key = s.agentDisplay
      if (!groups[key]) groups[key] = []
      groups[key].push(s)
    }
  } else {
    for (const s of filtered) {
      const key = s.cwd ? s.cwd.split(/[\\/]/).pop() || s.cwd : '(unknown)'
      if (!groups[key]) groups[key] = []
      groups[key].push(s)
    }
  }

  return (
    <div className="h-full flex flex-col bg-term-bg">
      {/* 顶部工具栏 */}
      <div className="flex items-center gap-1 px-2 py-1.5 border-b border-border-subtle bg-sidebar-bg">
        <button
          onClick={() => setViewMode('folder')}
          className={`px-2 py-0.5 text-xs rounded ${viewMode === 'folder' ? 'bg-sidebar-active text-text-primary' : 'text-text-muted hover:text-text-secondary'}`}
        >By folder</button>
        <button
          onClick={() => setViewMode('agent')}
          className={`px-2 py-0.5 text-xs rounded ${viewMode === 'agent' ? 'bg-sidebar-active text-text-primary' : 'text-text-muted hover:text-text-secondary'}`}
        >By agent</button>
        <div className="flex-1" />
        <label className="text-[10px] text-text-muted flex items-center gap-1 cursor-pointer">
          <input
            type="checkbox"
            checked={thisFolderOnly}
            onChange={e => setThisFolderOnly(e.target.checked)}
            className="accent-accent"
          />
          This folder only
        </label>
        <button
          onClick={loadSessions}
          className="text-text-muted hover:text-text-primary p-0.5 rounded"
          title="Refresh"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
        </button>
      </div>

      {/* 搜索 */}
      <div className="px-2 py-1 border-b border-border-subtle bg-sidebar-bg">
        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search sessions..."
          className="w-full bg-surface text-xs text-text-secondary px-2 py-1 rounded outline-none focus:ring-1 focus:ring-accent"
        />
      </div>

      {/* 会话列表 */}
      <div className="flex-1 overflow-y-auto">
        {loading && <div className="p-3 text-xs text-text-muted">Loading...</div>}

        {!loading && filtered.length === 0 && (
          <div className="p-4 text-xs text-text-muted text-center">
            <div className="mb-1">No sessions found</div>
            <div className="text-text-placeholder">
              Run <span className="text-accent">claude</span>, <span className="text-cyan-400">opencode</span>,
              or <span className="text-purple-400">codex</span> in a terminal to create one.
            </div>
          </div>
        )}

        {Object.entries(groups).map(([groupName, items]) => (
          <GroupSection
            key={groupName}
            name={groupName}
            sessions={items}
            viewMode={viewMode}
            onOpen={handleSessionClick}
            onResume={handleSessionDoubleClick}
          />
        ))}
      </div>

      {/* Session 详情模态 */}
      {viewingSession && (
        <SessionViewer
          session={viewingSession}
          onClose={() => setViewingSession(null)}
        />
      )}
    </div>
  )
}

function GroupSection({ name, sessions, viewMode, onOpen, onResume }: {
  name: string
  sessions: VaultSession[]
  viewMode: ViewMode
  onOpen?: (s: VaultSession) => void
  onResume?: (s: VaultSession) => void
}) {
  const [expanded, setExpanded] = useState(true)
  const firstAgent = sessions[0]?.agent || 'other'
  const colorClass = AGENT_COLORS[firstAgent] || AGENT_COLORS.other
  const icon = AGENT_ICONS[firstAgent] || '●'

  return (
    <div className="border-b border-border-subtle/30">
      <div
        onClick={() => setExpanded(v => !v)}
        className="flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-sidebar-hover sticky top-0 bg-term-bg z-10"
      >
        <span className={`text-xs ${colorClass}`}>{viewMode === 'agent' ? icon : '📁'}</span>
        <span className="text-xs text-text-primary font-medium truncate flex-1">{name}</span>
        <span className="text-[10px] text-text-muted">{sessions.length}</span>
        <span className="text-xs text-text-muted">{expanded ? '▾' : '▸'}</span>
      </div>
      {expanded && sessions.map(s => (
        <SessionRow key={s.filePath} session={s} onOpen={onOpen} onResume={onResume} />
      ))}
    </div>
  )
}

function SessionRow({ session, onOpen, onResume }: {
  session: VaultSession
  onOpen?: (s: VaultSession) => void
  onResume?: (s: VaultSession) => void
}) {
  const colorClass = AGENT_COLORS[session.agent] || AGENT_COLORS.other
  const icon = AGENT_ICONS[session.agent] || '●'
  const canResume = !!session.cwd && !!onResume

  return (
    <div
      onClick={() => onOpen?.(session)}
      onDoubleClick={() => canResume && onResume?.(session)}
      className="px-3 py-1.5 pl-7 cursor-pointer hover:bg-sidebar-hover flex items-center gap-2"
      title={
        canResume
          ? `${session.filePath}\n\n${session.title}\n\n[Single-click] Preview · [Double-click] Resume in ${session.agentVariant || 'claude'}`
          : `${session.filePath}\n\n${session.title}`
      }
    >
      <span className={`text-xs flex-shrink-0 ${colorClass}`}>{icon}</span>
      <span className="text-xs text-text-secondary truncate flex-1">{session.title}</span>
      {canResume && (
        <button
          onClick={(e) => { e.stopPropagation(); onResume?.(session) }}
          className="text-[10px] text-accent-green hover:text-accent-green flex-shrink-0 opacity-0 hover:opacity-100 group-hover:opacity-100 px-1.5 py-0.5 rounded hover:bg-surface"
          title="Resume this session"
        >
          ▶ Resume
        </button>
      )}
      <span className="text-[10px] text-text-placeholder flex-shrink-0">{relativeTime(session.updatedAt)}</span>
    </div>
  )
}

function relativeTime(ms: number): string {
  const diff = Date.now() - ms
  const sec = Math.floor(diff / 1000)
  if (sec < 60) return 'just now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  if (day < 7) return `${day}d ago`
  const wk = Math.floor(day / 7)
  if (wk < 4) return `${wk}w ago`
  const mo = Math.floor(day / 30)
  if (mo < 12) return `${mo}mo ago`
  return `${Math.floor(day / 365)}y ago`
}

declare global {
  interface Window {
    ttmux: any
  }
}
