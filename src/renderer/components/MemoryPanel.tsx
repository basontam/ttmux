import React, { useEffect, useState, useCallback } from 'react'

type MemoryType = 'instruction' | 'fact' | 'preference' | 'context' | 'observation' | 'decision' | 'rule' | 'snippet'

interface MemoryItem {
  id: string
  type: MemoryType
  content: string
  tags?: string[]
  createdAt: number
  updatedAt: number
  project?: string
}

interface Props {
  cwd: string
}

const MEMORY_TYPES: { key: MemoryType; label: string; icon: string; color: string }[] = [
  { key: 'instruction', label: 'Instruction', icon: '📌', color: 'text-blue-400' },
  { key: 'fact', label: 'Fact', icon: '📋', color: 'text-green-400' },
  { key: 'preference', label: 'Preference', icon: '⚙', color: 'text-purple-400' },
  { key: 'context', label: 'Context', icon: '🔗', color: 'text-cyan-400' },
  { key: 'observation', label: 'Observation', icon: '👁', color: 'text-yellow-400' },
  { key: 'decision', label: 'Decision', icon: '⚖', color: 'text-orange-400' },
  { key: 'rule', label: 'Rule', icon: '📐', color: 'text-red-400' },
  { key: 'snippet', label: 'Snippet', icon: '✂', color: 'text-pink-400' },
]

type Tab = 'memories' | 'claudemd'

export default function MemoryPanel({ cwd }: Props) {
  const [tab, setTab] = useState<Tab>('memories')
  const [memories, setMemories] = useState<MemoryItem[]>([])
  const [filter, setFilter] = useState<MemoryType | 'all'>('all')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<MemoryItem | null>(null)
  const [newContent, setNewContent] = useState('')
  const [newType, setNewType] = useState<MemoryType>('fact')
  const [showAdd, setShowAdd] = useState(false)
  const [message, setMessage] = useState('')

  // CLAUDE.md tab state
  const [claudeMdFiles, setClaudeMdFiles] = useState<{ type: string; path: string; content: string }[]>([])
  const [claudeMdIdx, setClaudeMdIdx] = useState(0)
  const [claudeMdEditing, setClaudeMdEditing] = useState(false)
  const [claudeMdContent, setClaudeMdContent] = useState('')

  const loadMemories = useCallback(async () => {
    const items = await window.ttmux?.memories?.load(cwd)
    setMemories(items || [])
  }, [cwd])

  const loadClaudeMd = useCallback(async () => {
    const files = await window.ttmux?.fs?.readMemory(cwd)
    setClaudeMdFiles(files || [])
  }, [cwd])

  useEffect(() => { loadMemories(); loadClaudeMd() }, [loadMemories, loadClaudeMd])

  const saveMemories = async (items: MemoryItem[]) => {
    await window.ttmux?.memories?.save(items, cwd)
    setMemories(items)
  }

  const addMemory = async () => {
    if (!newContent.trim()) return
    const item: MemoryItem = {
      id: crypto.randomUUID(),
      type: newType,
      content: newContent.trim(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      project: cwd || undefined,
    }
    const updated = [item, ...memories]
    await saveMemories(updated)
    setNewContent('')
    setShowAdd(false)
    flash('Added!')
  }

  const deleteMemory = async (id: string) => {
    const updated = memories.filter(m => m.id !== id)
    await saveMemories(updated)
    flash('Deleted')
  }

  const saveEdit = async () => {
    if (!editing) return
    const updated = memories.map(m => m.id === editing.id ? { ...editing, updatedAt: Date.now() } : m)
    await saveMemories(updated)
    setEditing(null)
    flash('Saved!')
  }

  const flash = (msg: string) => { setMessage(msg); setTimeout(() => setMessage(''), 2000) }

  // Filter + search
  const filtered = memories.filter(m => {
    if (filter !== 'all' && m.type !== filter) return false
    if (search && !m.content.toLowerCase().includes(search.toLowerCase())) return false
    return true
  })

  // CLAUDE.md save
  const saveClaudeMd = async () => {
    const file = claudeMdFiles[claudeMdIdx]
    if (!file) return
    await window.ttmux?.fs?.writeMemory(file.path, claudeMdContent)
    setClaudeMdEditing(false)
    loadClaudeMd()
    flash('Saved!')
  }

  return (
    <div className="h-full flex flex-col bg-term-bg">
      {/* Header + Tabs */}
      <div className="flex items-center border-b border-border-subtle bg-sidebar-bg">
        <button onClick={() => setTab('memories')} className={`px-3 py-2 text-xs border-b-2 ${tab === 'memories' ? 'border-accent text-text-primary' : 'border-transparent text-text-muted'}`}>
          🧠 Memories
        </button>
        <button onClick={() => setTab('claudemd')} className={`px-3 py-2 text-xs border-b-2 ${tab === 'claudemd' ? 'border-accent text-text-primary' : 'border-transparent text-text-muted'}`}>
          📄 CLAUDE.md
        </button>
        <div className="flex-1" />
        {message && <span className="text-[10px] text-green-400 mr-2">{message}</span>}
      </div>

      {/* ═══ Memories Tab ═══ */}
      {tab === 'memories' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Toolbar */}
          <div className="flex items-center gap-1 px-2 py-1.5 border-b border-border-subtle bg-surface">
            <select
              value={filter}
              onChange={e => setFilter(e.target.value as any)}
              className="bg-term-bg text-xs text-text-secondary px-1.5 py-0.5 rounded border border-border-subtle outline-none"
            >
              <option value="all">All types</option>
              {MEMORY_TYPES.map(t => <option key={t.key} value={t.key}>{t.icon} {t.label}</option>)}
            </select>
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search..."
              className="flex-1 bg-term-bg text-xs text-text-secondary px-2 py-0.5 rounded border border-border-subtle outline-none focus:border-accent"
            />
            <button onClick={() => setShowAdd(!showAdd)} className="text-xs text-accent hover:text-accent/80 px-2 py-0.5 rounded hover:bg-surface-hover">
              + Add
            </button>
          </div>

          {/* Add form */}
          {showAdd && (
            <div className="px-2 py-2 border-b border-border-subtle bg-surface space-y-1.5">
              <div className="flex items-center gap-2">
                <select value={newType} onChange={e => setNewType(e.target.value as MemoryType)} className="bg-term-bg text-xs text-text-secondary px-1.5 py-0.5 rounded border border-border-subtle outline-none">
                  {MEMORY_TYPES.map(t => <option key={t.key} value={t.key}>{t.icon} {t.label}</option>)}
                </select>
                <span className="text-[10px] text-text-placeholder">{cwd ? 'Project' : 'Global'}</span>
              </div>
              <textarea
                value={newContent}
                onChange={e => setNewContent(e.target.value)}
                placeholder="Memory content..."
                className="w-full bg-term-bg text-xs text-text-secondary px-2 py-1 rounded border border-border-subtle outline-none resize-none h-14 focus:border-accent"
              />
              <div className="flex justify-end gap-1">
                <button onClick={() => setShowAdd(false)} className="text-[10px] text-text-muted px-2 py-0.5 rounded hover:bg-surface-hover">Cancel</button>
                <button onClick={addMemory} className="text-[10px] text-white bg-accent px-2 py-0.5 rounded hover:opacity-90">Save</button>
              </div>
            </div>
          )}

          {/* Memory list */}
          <div className="flex-1 overflow-y-auto">
            {filtered.length === 0 && (
              <div className="p-4 text-center text-xs text-text-muted">
                <div className="text-2xl mb-2 opacity-30">🧠</div>
                <div>No memories yet</div>
                <div className="text-text-placeholder mt-1">Click "+ Add" to create semantic memories</div>
              </div>
            )}
            {filtered.map(m => (
              <MemoryCard key={m.id} item={m} onEdit={() => setEditing(m)} onDelete={() => deleteMemory(m.id)} />
            ))}
          </div>

          {/* Edit modal */}
          {editing && (
            <div className="absolute inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => setEditing(null)}>
              <div className="bg-term-bg rounded-lg border border-border-subtle p-3 w-[90%] max-h-[70%] flex flex-col" onClick={e => e.stopPropagation()}>
                <div className="flex items-center gap-2 mb-2">
                  <select value={editing.type} onChange={e => setEditing({ ...editing, type: e.target.value as MemoryType })} className="bg-surface text-xs px-1.5 py-0.5 rounded border border-border-subtle outline-none text-text-secondary">
                    {MEMORY_TYPES.map(t => <option key={t.key} value={t.key}>{t.icon} {t.label}</option>)}
                  </select>
                  <span className="text-[10px] text-text-placeholder flex-1">Editing</span>
                </div>
                <textarea
                  value={editing.content}
                  onChange={e => setEditing({ ...editing, content: e.target.value })}
                  className="flex-1 bg-surface text-xs text-text-secondary p-2 rounded border border-border-subtle outline-none resize-none min-h-[80px]"
                />
                <div className="flex justify-end gap-1 mt-2">
                  <button onClick={() => setEditing(null)} className="text-[10px] text-text-muted px-2 py-0.5 rounded hover:bg-surface-hover">Cancel</button>
                  <button onClick={saveEdit} className="text-[10px] text-white bg-accent px-2 py-0.5 rounded hover:opacity-90">Save</button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ═══ CLAUDE.md Tab ═══ */}
      {tab === 'claudemd' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {claudeMdFiles.length > 0 && (
            <div className="flex border-b border-border-subtle bg-sidebar-bg">
              {claudeMdFiles.map((f, idx) => (
                <button key={f.path} onClick={() => { setClaudeMdIdx(idx); setClaudeMdEditing(false) }}
                  className={`px-3 py-1.5 text-[11px] border-b-2 ${idx === claudeMdIdx ? 'border-accent text-text-primary' : 'border-transparent text-text-muted'}`}>
                  {f.type === 'project' ? '📁 Project' : '🌐 Global'}
                </button>
              ))}
            </div>
          )}
          {claudeMdFiles.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-xs text-text-muted">No CLAUDE.md found</div>
          ) : !claudeMdEditing ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-3 py-1 bg-surface border-b border-border-subtle">
                <span className="text-[10px] text-text-placeholder truncate">{claudeMdFiles[claudeMdIdx]?.path}</span>
                <button onClick={() => { setClaudeMdContent(claudeMdFiles[claudeMdIdx]?.content || ''); setClaudeMdEditing(true) }} className="text-[10px] text-accent px-2 py-0.5 rounded hover:bg-surface-hover">Edit</button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 text-xs text-text-secondary font-mono whitespace-pre-wrap leading-relaxed">
                {claudeMdFiles[claudeMdIdx]?.content || '(empty)'}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-3 py-1 bg-surface border-b border-border-subtle">
                <span className="text-[10px] text-yellow-400">Editing</span>
                <div className="flex gap-1">
                  <button onClick={() => setClaudeMdEditing(false)} className="text-[10px] text-text-muted px-2 py-0.5 rounded hover:bg-surface-hover">Cancel</button>
                  <button onClick={saveClaudeMd} className="text-[10px] text-white bg-accent px-2 py-0.5 rounded hover:opacity-90">Save</button>
                </div>
              </div>
              <textarea value={claudeMdContent} onChange={e => setClaudeMdContent(e.target.value)}
                className="flex-1 p-3 bg-term-bg text-xs text-text-secondary font-mono resize-none outline-none" spellCheck={false} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function MemoryCard({ item, onEdit, onDelete }: { item: MemoryItem; onEdit: () => void; onDelete: () => void }) {
  const typeInfo = MEMORY_TYPES.find(t => t.key === item.type) || MEMORY_TYPES[1]
  return (
    <div className="px-3 py-2 border-b border-border-subtle/30 hover:bg-sidebar-hover group">
      <div className="flex items-start gap-2">
        <span className={`text-xs flex-shrink-0 ${typeInfo.color}`}>{typeInfo.icon}</span>
        <div className="flex-1 min-w-0">
          <div className="text-xs text-text-secondary leading-relaxed line-clamp-3">{item.content}</div>
          <div className="flex items-center gap-2 mt-1">
            <span className={`text-[9px] ${typeInfo.color} opacity-70`}>{typeInfo.label}</span>
            <span className="text-[9px] text-text-placeholder">{new Date(item.updatedAt).toLocaleDateString()}</span>
            {item.project && <span className="text-[9px] text-text-placeholder">project</span>}
          </div>
        </div>
        <div className="flex gap-1 opacity-0 group-hover:opacity-100 flex-shrink-0">
          <button onClick={onEdit} className="text-[10px] text-accent px-1 hover:bg-surface rounded">✎</button>
          <button onClick={onDelete} className="text-[10px] text-red-400 px-1 hover:bg-surface rounded">✕</button>
        </div>
      </div>
    </div>
  )
}
