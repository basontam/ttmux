import React, { useState, useEffect, useRef } from 'react'

interface Action {
  id: string
  label: string
  shortcut?: string
  run: () => void
}

interface Props {
  actions: Action[]
  onClose: () => void
}

export default function CommandPalette({ actions, onClose }: Props) {
  const [query, setQuery] = useState('')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const filtered = actions.filter(a =>
    a.label.toLowerCase().includes(query.toLowerCase())
  )

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx(i => Math.min(i + 1, filtered.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx(i => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const action = filtered[selectedIdx]
      if (action) {
        action.run()
        onClose()
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-32 bg-black/40"
      onClick={onClose}
    >
      <div
        className="w-[600px] bg-sidebar-bg rounded-lg shadow-2xl border border-border-subtle overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={e => { setQuery(e.target.value); setSelectedIdx(0) }}
          onKeyDown={handleKey}
          placeholder="Type a command..."
          className="w-full px-4 py-3 bg-transparent text-text-primary outline-none border-b border-border-subtle"
        />
        <div className="max-h-96 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="px-4 py-3 text-text-muted text-sm">No matching commands</div>
          ) : (
            filtered.map((action, i) => (
              <div
                key={action.id}
                onClick={() => { action.run(); onClose() }}
                onMouseEnter={() => setSelectedIdx(i)}
                className={`px-4 py-2 flex items-center justify-between cursor-pointer ${
                  i === selectedIdx ? 'bg-sidebar-active text-text-primary' : 'text-text-secondary hover:bg-sidebar-hover'
                }`}
              >
                <span className="text-sm">{action.label}</span>
                {action.shortcut && (
                  <span className="text-xs text-text-muted font-mono">{action.shortcut}</span>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
