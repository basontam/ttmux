import React, { useState, useRef, useCallback, useEffect } from 'react'
import FileTreePane from './FileTreePane'
import GitPanel from './GitPanel'
import SmartPreview from './SmartPreview'
import RemoteFilesPane from './RemoteFilesPane'
import type { PaneInfo } from '../App'
import type { FileDirectory } from '../../shared/remoteWorkspace'
import VaultPane from './VaultPane'
import KanbanPanel from './KanbanPanel'
import ContextLedger from './ContextLedger'
import MemoryPanel from './MemoryPanel'
import PromptLibrary from './PromptLibrary'

export type RightPaneType = 'files' | 'git' | 'preview' | 'vault' | 'kanban' | 'usage' | 'memory' | 'prompts' | null

interface Props {
  pane?:PaneInfo
  directory?: FileDirectory
  filesFocus: number
  visible: boolean
  type: RightPaneType
  cwd: string
  selectedFile: string
  activePaneId: number | null
  onSelectFile: (path: string) => void
  onChangeType: (type: RightPaneType) => void
  onClearSelectedFile?: () => void
  onFileInsert?: (path: string) => void
  onResumeSession?: (session: any) => void
  onPromptInject?: (text: string) => void
}

const MIN_WIDTH = 200
const MAX_WIDTH = 800
const STORAGE_KEY = 'ttmux.rightPanel.width'

export default function RightPanel({ pane,directory,filesFocus,visible, type, cwd, selectedFile, activePaneId, onSelectFile, onChangeType, onClearSelectedFile, onFileInsert, onResumeSession, onPromptInject }: Props) {
  const [local,setLocal]=useState(false)
  const hasRemote = !!(directory || pane?.remote)
  useEffect(() => setLocal(false), [filesFocus])
  const filesTab=type==='files'||type==='preview'
  const [width, setWidth] = useState<number>(() => {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved ? Number(saved) : 360
  })
  const [resizing, setResizing] = useState(false)
  const startXRef = useRef(0)
  const startWidthRef = useRef(0)

  // 持久化宽度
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

  if (!visible || !type) return null

  return (
    <div className="flex h-full">
      <div
        className="bg-sidebar-bg flex flex-col border-r border-border-subtle"
        style={{ width: `${width}px`, minWidth: `${MIN_WIDTH}px` }}
      >
        {/* 标签栏 */}
        <div className="h-10 flex items-center border-b border-border-subtle bg-sidebar-bg flex-shrink-0 overflow-x-auto">
          <PaneTab label="Files" icon="📁" active={type === 'files'} onClick={() => onChangeType('files')} />
          <PaneTab label="Git" icon="±" active={type === 'git'} onClick={() => onChangeType('git')} />
          <PaneTab label="Kanban" icon="📋" active={type === 'kanban'} onClick={() => onChangeType('kanban')} />
          <PaneTab label="Usage" icon="📊" active={type === 'usage'} onClick={() => onChangeType('usage')} />
          <PaneTab label="Memory" icon="🧠" active={type === 'memory'} onClick={() => onChangeType('memory')} />
          <PaneTab label="Prompts" icon="💬" active={type === 'prompts'} onClick={() => onChangeType('prompts')} />
          <PaneTab label="Vault" icon="🗄" active={type === 'vault'} onClick={() => onChangeType('vault')} />
          <PaneTab label="Preview" icon="👁" active={type === 'preview'} onClick={() => onChangeType('preview')} />
          <div className="flex-1" />
          <button
            onClick={() => onChangeType(null)}
            className="px-3 text-text-muted hover:text-text-primary text-sm flex-shrink-0"
            title="Close panel"
          >
            ✕
          </button>
        </div>

        {/* 内容 */}
        {hasRemote && filesTab && <div className="flex gap-3 px-3 py-1 text-xs border-b border-border-subtle">
          <button aria-pressed={!local} className={!local?'text-accent':''} onClick={()=>{setLocal(false);onChangeType('files')}}>服务器</button>
          <button aria-pressed={local} className={local?'text-accent':''} onClick={()=>{setLocal(true);onChangeType('files')}}>本地</button>
        </div>}
        <div className="flex-1 overflow-hidden">
          {hasRemote && filesTab && !local && pane && (directory
            ? <RemoteFilesPane pane={pane} target={directory} previewMode={type==='preview'} onPreview={v=>onChangeType(v?'preview':'files')}/>
            : <div role="status" className="p-3 text-xs text-text-muted">{pane.remoteStatus?.phase==='connected'?'正在定位远端工作目录…':'等待接回远端会话'}</div>)}
          {type === 'files' && (!hasRemote||local) && <FileTreePane rootPath={cwd} onFileSelect={onSelectFile} onFileInsert={onFileInsert} />}
          {type === 'git' && <GitPanel cwd={cwd} />}
          {type === 'kanban' && <KanbanPanel paneId={activePaneId} />}
          {type === 'usage' && <ContextLedger paneId={activePaneId} />}
          {type === 'memory' && <MemoryPanel cwd={cwd} />}
          {type === 'prompts' && <PromptLibrary onInject={onPromptInject} />}
          {type === 'vault' && <VaultPane cwd={cwd} onResumeSession={onResumeSession} />}
          {type === 'preview' && (!hasRemote||local) && <SmartPreview filePath={selectedFile} onClose={onClearSelectedFile} />}
        </div>
      </div>

      {/* 拖拽手柄（在右边缘） */}
      <div
        className={`w-1 cursor-col-resize hover:bg-accent/50 transition-colors flex-shrink-0 ${resizing ? 'bg-accent' : 'bg-surface'}`}
        onMouseDown={onMouseDown}
        title="Drag to resize"
      />
    </div>
  )
}

function PaneTab({ label, icon, active, onClick }: { label: string; icon: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`px-2 h-full text-[11px] flex items-center gap-1 border-b-2 transition-colors flex-shrink-0 ${
        active
          ? 'border-accent text-text-primary bg-sidebar-active'
          : 'border-transparent text-text-muted hover:text-text-secondary'
      }`}
    >
      <span>{icon}</span>
      <span>{label}</span>
    </button>
  )
}
