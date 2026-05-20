import React from 'react'
import type { Notification } from '../App'

interface Props {
  notifications: Notification[]
  onClose: () => void
  onMarkRead: (id: number) => void
  onJump: (workspaceId: number, paneId: number) => void
}

export default function NotificationPanel({ notifications, onClose, onMarkRead, onJump }: Props) {
  const unread = notifications.filter(n => !n.read)

  return (
    <div className="w-80 bg-sidebar-bg border-l border-border-subtle flex flex-col">
      {/* Header */}
      <div className="h-10 flex items-center justify-between px-4 border-b border-border-subtle">
        <span className="text-sm font-medium text-text-primary">
          Notifications {unread.length > 0 && <span className="text-accent">({unread.length})</span>}
        </span>
        <button onClick={onClose} className="text-text-muted hover:text-text-primary text-sm">✕</button>
      </div>

      {/* Notification list */}
      <div className="flex-1 overflow-y-auto">
        {notifications.length === 0 ? (
          <div className="p-4 text-center text-text-muted text-sm">No notifications</div>
        ) : (
          notifications.map(n => (
            <div
              key={n.id}
              onClick={() => { onMarkRead(n.id); onJump(n.workspaceId, n.paneId) }}
              className={`px-4 py-3 border-b border-border-subtle/50 cursor-pointer hover:bg-sidebar-hover transition-colors ${
                !n.read ? 'bg-accent/5' : ''
              }`}
            >
              <div className="flex items-center gap-2">
                {!n.read && <span className="w-2 h-2 rounded-full bg-accent flex-shrink-0" />}
                <span className="text-sm text-text-primary font-medium truncate">{n.title}</span>
                {n.agent && <span className="text-xs text-accent bg-accent/10 px-1.5 py-0.5 rounded">{n.agent}</span>}
              </div>
              <p className="text-xs text-text-muted mt-1 truncate">{n.body}</p>
              <span className="text-xs text-text-placeholder mt-1 block">
                {new Date(n.timestamp).toLocaleTimeString()}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
