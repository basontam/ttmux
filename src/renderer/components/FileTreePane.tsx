import React, { useState, useEffect } from 'react'

declare global {
  interface Window {
    ttmux: {
      fs?: {
        readDir: (path: string) => Promise<FileEntry[]>
        readFile: (path: string) => Promise<string>
        gitDiff: (cwd: string) => Promise<string>
        home: () => Promise<string>
        pickDir: () => Promise<string | null>
      }
    }
  }
}

export interface FileEntry {
  name: string
  path: string
  isDir: boolean
  children?: FileEntry[]
}

interface Props {
  rootPath: string
  onFileSelect?: (path: string) => void          // 单击：选中（用于 preview）
  onFileInsert?: (path: string) => void          // 双击：插入路径到终端
}

export default function FileTreePane({ rootPath, onFileSelect, onFileInsert }: Props) {
  const [currentRoot, setCurrentRoot] = useState<string>('')
  const [tree, setTree] = useState<FileEntry[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selectedPath, setSelectedPath] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>('')

  useEffect(() => {
    (async () => {
      let root = rootPath
      if (!root && window.ttmux?.fs?.home) {
        root = await window.ttmux.fs.home()
      }
      if (!root) root = '.'
      setCurrentRoot(root)
    })()
  }, [rootPath])

  useEffect(() => {
    if (!currentRoot) return
    setLoading(true)
    setError('')
    loadDir(currentRoot)
      .then(entries => { setTree(entries); setLoading(false) })
      .catch(e => { setError(e.message || 'Failed to load directory'); setLoading(false) })
  }, [currentRoot])

  async function loadDir(dirPath: string): Promise<FileEntry[]> {
    if (window.ttmux?.fs?.readDir) {
      return (await window.ttmux.fs.readDir(dirPath)) || []
    }
    return []
  }

  async function pickDirectory() {
    if (window.ttmux?.fs?.pickDir) {
      const path = await window.ttmux.fs.pickDir()
      if (path) {
        setCurrentRoot(path)
        setExpanded(new Set())
      }
    }
  }

  function goUp() {
    if (!currentRoot) return
    const parts = currentRoot.replace(/\\/g, '/').split('/').filter(Boolean)
    if (parts.length <= 1) return
    parts.pop()
    let parent = parts.join('/')
    if (currentRoot.match(/^[A-Z]:/i)) parent = parts.join('\\')
    setCurrentRoot(parent)
    setExpanded(new Set())
  }

  function refresh() {
    setLoading(true)
    loadDir(currentRoot)
      .then(entries => { setTree(entries); setLoading(false) })
      .catch(e => { setError(e.message); setLoading(false) })
  }

  function toggleExpand(path: string) {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  // 文件拖拽：开始拖动时，将文件路径放入 dataTransfer
  function handleDragStart(e: React.DragEvent, entry: FileEntry) {
    if (entry.isDir) return
    // 用 text/plain，xterm 拖放或自定义 drop handler 都能读
    e.dataTransfer.setData('text/plain', entry.path)
    e.dataTransfer.setData('application/x-ttmux-path', entry.path)
    e.dataTransfer.effectAllowed = 'copyMove'
  }

  function renderEntry(entry: FileEntry, depth: number = 0): React.ReactNode {
    const isExpanded = expanded.has(entry.path)
    const isSelected = selectedPath === entry.path

    return (
      <div key={entry.path}>
        <div
          draggable={!entry.isDir}
          onDragStart={(e) => handleDragStart(e, entry)}
          className={`flex items-center gap-1 px-2 py-0.5 cursor-pointer text-sm hover:bg-sidebar-hover rounded select-none ${
            isSelected ? 'bg-sidebar-active text-text-primary' : 'text-text-secondary'
          }`}
          style={{ paddingLeft: `${depth * 16 + 8}px` }}
          onClick={() => {
            if (entry.isDir) {
              toggleExpand(entry.path)
            } else {
              setSelectedPath(entry.path)
              onFileSelect?.(entry.path)
            }
          }}
          onDoubleClick={(e) => {
            e.stopPropagation()
            if (!entry.isDir) {
              // 双击 → 插入路径到终端
              onFileInsert?.(entry.path)
            } else {
              // 文件夹双击 → 进入该目录
              setCurrentRoot(entry.path)
              setExpanded(new Set())
            }
          }}
          title={entry.isDir ? entry.path : `${entry.path} (Double-click to insert into terminal, or drag)`}
        >
          <span className="text-xs w-3 text-text-muted flex items-center justify-center">
            {entry.isDir ? (isExpanded ? '▼' : '▶') : ''}
          </span>
          <span className={`flex items-center justify-center w-4 ${entry.isDir ? 'text-amber-500/80' : 'text-text-muted'}`}>
            {entry.isDir ? (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
              </svg>
            ) : (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
            )}
          </span>
          <span className="truncate flex-1">{entry.name}</span>
        </div>
        {entry.isDir && isExpanded && entry.children?.map(child => renderEntry(child, depth + 1))}
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col bg-term-bg">
      <div className="flex items-center gap-0.5 px-2 py-1.5 border-b border-border-subtle bg-sidebar-bg">
        <button
          onClick={goUp}
          className="w-6 h-6 flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-sidebar-hover rounded"
          title="Parent directory"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="19" x2="12" y2="5" />
            <polyline points="5 12 12 5 19 12" />
          </svg>
        </button>
        <button
          onClick={refresh}
          className="w-6 h-6 flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-sidebar-hover rounded"
          title="Refresh"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
        </button>
        <button
          onClick={pickDirectory}
          className="w-6 h-6 flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-sidebar-hover rounded"
          title="Open directory..."
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
          </svg>
        </button>
        <span className="text-xs text-text-muted truncate flex-1 ml-2" title={currentRoot}>
          {currentRoot}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto py-2">
        {loading && <div className="px-3 text-xs text-text-muted">Loading...</div>}
        {error && <div className="px-3 text-xs text-red-400">{error}</div>}
        {!loading && !error && tree.length === 0 && (
          <div className="px-3 text-xs text-text-muted">Empty directory</div>
        )}
        {!loading && tree.map(entry => renderEntry(entry))}
      </div>

      <div className="px-3 py-1 border-t border-border-subtle text-[10px] text-text-placeholder bg-sidebar-bg">
        Click=preview · Double-click=insert · Drag=insert
      </div>
    </div>
  )
}

function getFileIcon(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase()
  switch (ext) {
    case 'ts': case 'tsx': return '🟦'
    case 'js': case 'jsx': return '🟨'
    case 'json': return '📋'
    case 'md': return '📝'
    case 'css': case 'scss': return '🎨'
    case 'html': return '🌐'
    case 'py': return '🐍'
    case 'rs': return '🦀'
    case 'go': return '🔵'
    default: return '📄'
  }
}
