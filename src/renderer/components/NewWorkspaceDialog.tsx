import React, { useState, useRef, useEffect } from 'react'

interface Props {
  defaultName: string
  onConfirm: (name?: string) => void
  onCancel: () => void
}

export default function NewWorkspaceDialog({ defaultName, onConfirm, onCancel }: Props) {
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') {
      onConfirm(value || undefined)
    } else if (e.key === 'Escape') {
      onCancel()
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onCancel}>
      <div
        className="bg-sidebar-bg border border-border-subtle rounded-xl shadow-2xl p-5 w-80"
        onClick={e => e.stopPropagation()}
      >
        <h3 className="text-sm font-semibold text-text-primary mb-3">New Workspace</h3>
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={e => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={defaultName}
          className="w-full px-3 py-2 bg-term-bg text-text-primary text-sm rounded-lg border border-border-subtle focus:border-accent focus:outline-none"
        />
        <div className="flex justify-end gap-2 mt-4">
          <button
            onClick={onCancel}
            className="px-3 py-1.5 text-xs text-text-muted hover:text-text-primary rounded-md hover:bg-sidebar-hover transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={() => onConfirm(value || undefined)}
            className="px-3 py-1.5 text-xs bg-accent text-white rounded-md hover:opacity-90 transition-opacity"
          >
            Create
          </button>
        </div>
        <p className="text-[10px] text-text-placeholder mt-2">
          Leave empty to use "{defaultName}"
        </p>
      </div>
    </div>
  )
}
