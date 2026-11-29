import React, { useState, useRef, useEffect } from 'react'
import { binding, type RemoteBinding } from '../../shared/remoteWorkspace'

interface Props {
  defaultName: string
  onConfirm: (name?: string, remote?: RemoteBinding) => void
  onCancel: () => void
}

export default function NewWorkspaceDialog({ defaultName, onConfirm, onCancel }: Props) {
  const [value, setValue] = useState('')
  const [remote,setRemote]=useState(false)
  const [host,setHost]=useState('')
  const [session,setSession]=useState('')
  const [root,setRoot]=useState('')
  const [error,setError]=useState('')
  const submit=()=>{
    try { onConfirm(value.trim() || (remote ? session.trim() : undefined), remote ? binding({host:host.trim(),session:session.trim(),root:root.trim()}) : undefined) }
    catch(e){ setError(String(e)) }
  }
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') {
      submit()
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
          className="w-full px-3 py-2 bg-term-bg text-text-primary text-sm rounded-lg border border-border focus:border-accent focus:outline-none"
        />
        <label className="flex gap-2 mt-3 text-xs"><input type="checkbox" checked={remote} onChange={e=>setRemote(e.target.checked)}/>接回已有远端 tmux</label>
        {remote && <div className="grid gap-2 mt-3 text-xs">
          {[['SSH 主机别名',host,setHost],['tmux 会话名',session,setSession],['宿主机项目目录（可选）',root,setRoot]].map(([label,val,set])=>
            <label key={String(label)}>{String(label)}<input className="block w-full bg-term-bg border p-1" value={String(val)} onKeyDown={handleKeyDown} onChange={e=>(set as (s:string)=>void)(e.target.value)}/></label>)}
        </div>}
        {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
        <div className="flex justify-end gap-2 mt-4">
          <button
            onClick={onCancel}
            className="px-3 py-1.5 text-xs text-text-muted hover:text-text-primary rounded-md hover:bg-sidebar-hover transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={submit}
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
