import React, { useState, useRef, useCallback, useEffect } from 'react'
import type { Workspace, Notification, PaneInfo } from '../App'
import UpdateBar from './UpdateBar'
import { leafPaneIds } from '../utils/workspaceSession'

function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return `${days}d`
}

interface Props {
  panes: Map<number,PaneInfo>
  workspaces: Workspace[]
  activeId: number | null
  onSelect: (id: number) => void
  onReconnect: (workspaceId: number, paneId: number) => void
  onAdd: () => void
  onClose: (id: number) => void
  onRename: (id: number, name: string) => void
  onChangeCwd: (id: number, cwd: string) => void
  onSettings?: () => void
  notifications: Notification[]
}

const MIN_WIDTH = 160
const MAX_WIDTH = 500
const STORAGE_KEY = 'ttmux.sidebar.width'

export default function Sidebar({ panes, workspaces, activeId, onSelect, onReconnect, onAdd, onClose, onRename, onChangeCwd, onSettings, notifications }: Props) {
  const [renamingId, setRenamingId] = useState<number | null>(null)
  const [renameValue, setRenameValue] = useState('')

  // 可调宽度
  const [width, setWidth] = useState<number>(() => {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved ? Number(saved) : 224
  })
  const [resizing, setResizing] = useState(false)
  const startXRef = useRef(0)
  const startWidthRef = useRef(0)

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, String(width))
  }, [width])

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    setResizing(true)
    startXRef.current = e.clientX
    startWidthRef.current = width
  }, [width])

  useEffect(() => {
    if (!resizing) return
    const onMove = (e: MouseEvent) => {
      const dx = e.clientX - startXRef.current
      const newWidth = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, startWidthRef.current + dx))
      setWidth(newWidth)
    }
    const onUp = () => setResizing(false)
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
  }, [resizing])

  function startRename(ws: Workspace) {
    setRenamingId(ws.id)
    setRenameValue(ws.name)
  }

  function commitRename() {
    if (renamingId !== null && renameValue.trim()) {
      onRename(renamingId, renameValue.trim())
    }
    setRenamingId(null)
  }

  async function pickDir(id: number) {
    if (window.ttmux?.fs?.pickDir) {
      const path = await window.ttmux.fs.pickDir()
      if (path) onChangeCwd(id, path)
    }
  }

  return (
    <div className="flex h-full flex-shrink-0">
      <div
        className="bg-sidebar-bg flex flex-col border-r border-border-subtle"
        style={{ width: `${width}px`, minWidth: `${MIN_WIDTH}px` }}
      >
      {/* 工作区列表 */}
      <div className="flex-1 overflow-y-auto py-2">
        {workspaces.map(ws => {
          const wsNotifs = notifications.filter(n => n.workspaceId === ws.id && !n.read)
          const isRenaming = renamingId === ws.id
          const remotePanes = leafPaneIds(ws.splits).map(id => panes.get(id)).filter((p): p is PaneInfo => !!p?.remote)

          return (
            <div
              key={ws.id}
              onClick={() => !isRenaming && onSelect(ws.id)}
              onDoubleClick={() => startRename(ws)}
              className={`group mx-2 mb-1 px-3 py-2.5 rounded-lg cursor-pointer transition-all ${
                ws.id === activeId
                  ? 'bg-term-bg text-text-primary shadow-sm border-l-2 border-accent-green'
                  : 'text-text-muted hover:bg-sidebar-hover hover:text-text-secondary'
              } ${ws.unread ? 'notify-ring' : ''}`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span className={`text-sm flex-shrink-0 ${ws.unread ? 'text-notify-ring' : 'text-accent'}`}>●</span>
                  {isRenaming ? (
                    <input
                      type="text"
                      value={renameValue}
                      onChange={e => setRenameValue(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={e => {
                        if (e.key === 'Enter') commitRename()
                        else if (e.key === 'Escape') setRenamingId(null)
                        e.stopPropagation()
                      }}
                      onClick={e => e.stopPropagation()}
                      autoFocus
                      className="flex-1 bg-sidebar-bg text-text-primary text-sm px-1 outline-none border border-accent rounded"
                    />
                  ) : (
                    <span className="text-sm font-medium truncate">{ws.name}</span>
                  )}
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  {wsNotifs.length > 0 && !isRenaming && (
                    <span className="w-5 h-5 flex items-center justify-center text-xs bg-accent/20 text-accent rounded-full">
                      {wsNotifs.length}
                    </span>
                  )}
                  {!isRenaming && (
                    <>
                      <button
                        onClick={e => { e.stopPropagation(); startRename(ws) }}
                        className="opacity-0 group-hover:opacity-100 text-text-muted hover:text-text-primary p-0.5 rounded"
                        title="Rename (or double-click)"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                        </svg>
                      </button>
                      <button
                        onClick={e => { e.stopPropagation(); pickDir(ws.id) }}
                        className="opacity-0 group-hover:opacity-100 text-text-muted hover:text-text-primary p-0.5 rounded"
                        title="Set working directory"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                        </svg>
                      </button>
                      <button
                        onClick={e => { e.stopPropagation(); onClose(ws.id) }}
                        className="opacity-0 group-hover:opacity-100 text-text-muted hover:text-red-400 p-0.5 rounded"
                        title="Close"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {!isRenaming && remotePanes.map(pane => {
                const status = pane.remoteStatus
                const unopened = !status && pane.ptyId == null && ws.id !== activeId
                const retry = status?.phase === 'waiting' || status?.phase === 'paused'
                const label = status?.phase === 'connected' ? '已连接' : retry ? '已断开连接' : unopened ? '等待接回' : '正在接回'
                const target = pane.remote!.host + ':' + pane.remote!.session
                return <div key={pane.id} className="pl-5 mt-1 flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
                  {remotePanes.length > 1 && <span className="truncate max-w-full" title={target}>{pane.remote!.session}</span>}
                  <span role="status" title={status?.reason || target}>{label}</span>
                  {(retry || unopened) && <button type="button" className="shrink-0 text-accent hover:underline focus-visible:underline"
                    title={'重新连接 ' + target} onDoubleClick={e => e.stopPropagation()}
                    onClick={e => { e.stopPropagation(); onReconnect(ws.id, pane.id) }}>重新连接</button>}
                  {status?.phase === 'paused' && status.reason && <span className="basis-full break-words">{status.reason}</span>}
                </div>
              })}
              {ws.topic && !isRenaming && (
                <div className="mt-1 text-xs text-text-placeholder pl-5 truncate flex items-center gap-1" title={ws.topic}>
                  <span className="text-accent-green flex-shrink-0">💬</span>
                  <span className="truncate">{ws.topic}</span>
                </div>
              )}

              {/* cwd 显示 */}
              {ws.cwd && !isRenaming && (
                <div className="mt-1 text-xs text-text-placeholder pl-5 truncate flex items-center gap-1" title={ws.cwd}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                  </svg>
                  <span className="truncate">{ws.cwd.split(/[\\/]/).pop() || ws.cwd}</span>
                </div>
              )}

              {/* 元数据 */}
              {ws.gitBranch && !isRenaming && (
                <div className="mt-0.5 text-xs text-text-muted pl-5 truncate flex items-center gap-1">
                  <span className="text-green-500">⎇</span> {ws.gitBranch}
                </div>
              )}
              {ws.lastSession && !isRenaming && (
                <div className="mt-0.5 text-xs text-text-placeholder pl-5 truncate flex items-center gap-1.5">
                  <span className="text-accent-green">✓</span>
                  <span className="truncate">{ws.lastSession.title}</span>
                  <span className="flex-shrink-0 text-[10px] opacity-70">{formatRelativeTime(ws.lastSession.updatedAt)}</span>
                  {ws.lastSession.messageCount > 0 && (
                    <span className="flex-shrink-0 text-[9px] px-1 py-0 bg-accent/10 text-accent rounded">
                      {ws.lastSession.messageCount}
                    </span>
                  )}
                </div>
              )}
              {ws.notification && !isRenaming && !ws.lastSession && (
                <div className="mt-0.5 text-xs text-text-muted pl-5 truncate">
                  {ws.notification}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* 底部操作 */}
      <div className="p-2 border-t border-border-subtle space-y-1">
        <UpdateBar />
        <div className="flex items-center gap-1">
          <button
            onClick={onAdd}
            className="flex-1 py-2 text-xs text-text-muted hover:text-text-primary hover:bg-sidebar-hover rounded-md transition-colors flex items-center justify-center gap-1"
          >
            <span className="text-base leading-none">+</span> New Workspace
          </button>
          {onSettings && (
            <button
              onClick={onSettings}
              className="w-8 h-8 flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-sidebar-hover rounded-md transition-colors"
              title="Settings (Ctrl+,)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          )}
        </div>
        <div className="text-center text-[10px] text-text-placeholder pt-1">
          Double-click to rename
        </div>
      </div>
      </div>

      {/* 右边缘拖拽手柄 */}
      <div
        className={`w-1 cursor-col-resize hover:bg-accent/50 transition-colors flex-shrink-0 ${
          resizing ? 'bg-accent' : 'bg-transparent hover:bg-accent/40'
        }`}
        onMouseDown={onMouseDown}
        title="Drag to resize sidebar"
      />
    </div>
  )
}


