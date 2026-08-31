import React, { useEffect, useState, useCallback } from 'react'

interface PromptItem {
  id: string
  name: string
  content: string
  category: string
  tags?: string[]
  createdAt: number
}

interface Props {
  onInject?: (text: string) => void
}

const CATEGORIES = ['General', 'Code Review', 'Debug', 'Refactor', 'Testing', 'Documentation', 'Custom']

export default function PromptLibrary({ onInject }: Props) {
  const [prompts, setPrompts] = useState<PromptItem[]>([])
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<string>('all')
  const [showAdd, setShowAdd] = useState(false)
  const [editing, setEditing] = useState<PromptItem | null>(null)
  const [message, setMessage] = useState('')

  // New prompt form
  const [newName, setNewName] = useState('')
  const [newContent, setNewContent] = useState('')
  const [newCategory, setNewCategory] = useState('General')

  const load = useCallback(async () => {
    const items = await window.ttmux?.prompts?.load()
    setPrompts(items || [])
  }, [])

  useEffect(() => { load() }, [load])

  const save = async (items: PromptItem[]) => {
    await window.ttmux?.prompts?.save(items)
    setPrompts(items)
  }

  const addPrompt = async () => {
    if (!newName.trim() || !newContent.trim()) return
    const item: PromptItem = {
      id: crypto.randomUUID(),
      name: newName.trim(),
      content: newContent.trim(),
      category: newCategory,
      createdAt: Date.now(),
    }
    await save([item, ...prompts])
    setNewName('')
    setNewContent('')
    setShowAdd(false)
    flash('Added!')
  }

  const deletePrompt = async (id: string) => {
    await save(prompts.filter(p => p.id !== id))
    flash('Deleted')
  }

  const saveEdit = async () => {
    if (!editing) return
    await save(prompts.map(p => p.id === editing.id ? editing : p))
    setEditing(null)
    flash('Saved!')
  }

  const inject = (content: string) => {
    onInject?.(content)
    flash('Injected ✓')
  }

  const flash = (msg: string) => { setMessage(msg); setTimeout(() => setMessage(''), 2000) }

  const filtered = prompts.filter(p => {
    if (category !== 'all' && p.category !== category) return false
    if (search && !p.name.toLowerCase().includes(search.toLowerCase()) && !p.content.toLowerCase().includes(search.toLowerCase())) return false
    return true
  })

  return (
    <div className="h-full flex flex-col bg-term-bg">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border-subtle bg-sidebar-bg">
        <span className="text-xs text-text-muted font-medium uppercase tracking-wider">Prompts</span>
        <div className="flex items-center gap-1">
          {message && <span className="text-[10px] text-green-400">{message}</span>}
          <button onClick={() => setShowAdd(!showAdd)} className="text-xs text-accent hover:text-accent/80 px-2 py-0.5 rounded hover:bg-surface-hover">+ New</button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-1 px-2 py-1.5 border-b border-border-subtle bg-surface">
        <select value={category} onChange={e => setCategory(e.target.value)}
          className="bg-term-bg text-xs text-text-secondary px-1.5 py-0.5 rounded border border-border-subtle outline-none">
          <option value="all">All</option>
          {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <input type="text" value={search} onChange={e => setSearch(e.target.value)}
          placeholder="Search prompts..."
          className="flex-1 bg-term-bg text-xs text-text-secondary px-2 py-0.5 rounded border border-border-subtle outline-none focus:border-accent" />
      </div>

      {/* Add form */}
      {showAdd && (
        <div className="px-2 py-2 border-b border-border-subtle bg-surface space-y-1.5">
          <div className="flex gap-2">
            <input type="text" value={newName} onChange={e => setNewName(e.target.value)} placeholder="Prompt name"
              className="flex-1 bg-term-bg text-xs text-text-primary px-2 py-1 rounded border border-border-subtle outline-none focus:border-accent" />
            <select value={newCategory} onChange={e => setNewCategory(e.target.value)}
              className="bg-term-bg text-xs text-text-secondary px-1.5 py-0.5 rounded border border-border-subtle outline-none">
              {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <textarea value={newContent} onChange={e => setNewContent(e.target.value)} placeholder="Prompt content... (supports {{cwd}}, {{file}} variables)"
            className="w-full bg-term-bg text-xs text-text-secondary px-2 py-1 rounded border border-border-subtle outline-none resize-none h-20 font-mono focus:border-accent" />
          <div className="flex justify-end gap-1">
            <button onClick={() => setShowAdd(false)} className="text-[10px] text-text-muted px-2 py-0.5 rounded hover:bg-surface-hover">Cancel</button>
            <button onClick={addPrompt} className="text-[10px] text-white bg-accent px-2 py-0.5 rounded hover:opacity-90">Save</button>
          </div>
        </div>
      )}

      {/* Prompt list */}
      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 && (
          <div className="p-4 text-center text-xs text-text-muted">
            <div className="text-2xl mb-2 opacity-30">💬</div>
            <div>No prompts yet</div>
            <div className="text-text-placeholder mt-1">Create reusable prompts for quick injection</div>
          </div>
        )}
        {filtered.map(p => (
          <PromptCard key={p.id} item={p} onInject={() => inject(p.content)} onEdit={() => setEditing(p)} onDelete={() => deletePrompt(p.id)} />
        ))}
      </div>

      {/* Export/Import */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-t border-border-subtle text-[10px] text-text-muted">
        <button onClick={() => { navigator.clipboard.writeText(JSON.stringify(prompts, null, 2)); flash('Copied!') }}
          className="hover:text-accent">Export</button>
        <span>|</span>
        <button onClick={async () => {
          const text = prompt('Paste prompts JSON:')
          if (!text) return
          try { const imported = JSON.parse(text); if (Array.isArray(imported)) { await save([...imported, ...prompts]); flash('Imported!') } } catch { alert('Invalid JSON') }
        }} className="hover:text-accent">Import</button>
        <span className="ml-auto">{prompts.length} prompts</span>
      </div>

      {/* Edit modal */}
      {editing && (
        <div className="absolute inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => setEditing(null)}>
          <div className="bg-term-bg rounded-lg border border-border-subtle p-3 w-[90%] max-h-[70%] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex gap-2 mb-2">
              <input type="text" value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })}
                className="flex-1 bg-surface text-xs text-text-primary px-2 py-1 rounded border border-border-subtle outline-none" />
              <select value={editing.category} onChange={e => setEditing({ ...editing, category: e.target.value })}
                className="bg-surface text-xs text-text-secondary px-1.5 py-0.5 rounded border border-border-subtle outline-none">
                {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <textarea value={editing.content} onChange={e => setEditing({ ...editing, content: e.target.value })}
              className="flex-1 bg-surface text-xs text-text-secondary p-2 rounded border border-border-subtle outline-none resize-none min-h-[100px] font-mono" />
            <div className="flex justify-end gap-1 mt-2">
              <button onClick={() => setEditing(null)} className="text-[10px] text-text-muted px-2 py-0.5 rounded hover:bg-surface-hover">Cancel</button>
              <button onClick={saveEdit} className="text-[10px] text-white bg-accent px-2 py-0.5 rounded hover:opacity-90">Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function PromptCard({ item, onInject, onEdit, onDelete }: { item: PromptItem; onInject: () => void; onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="px-3 py-2 border-b border-border-subtle/30 hover:bg-sidebar-hover group">
      <div className="flex items-center gap-2">
        <span className="text-xs text-text-primary font-medium truncate flex-1">{item.name}</span>
        <span className="text-[9px] text-text-placeholder bg-surface px-1.5 py-0.5 rounded">{item.category}</span>
      </div>
      <div className="text-[11px] text-text-muted mt-0.5 line-clamp-2 font-mono">{item.content}</div>
      <div className="flex items-center gap-1 mt-1 opacity-0 group-hover:opacity-100">
        <button onClick={onInject} className="text-[10px] text-accent px-1.5 py-0.5 rounded hover:bg-surface">▶ Inject</button>
        <button onClick={onEdit} className="text-[10px] text-text-muted px-1.5 py-0.5 rounded hover:bg-surface">✎ Edit</button>
        <button onClick={onDelete} className="text-[10px] text-red-400 px-1.5 py-0.5 rounded hover:bg-surface">✕</button>
      </div>
    </div>
  )
}
