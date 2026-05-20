import React, { useState, useRef, useCallback, useEffect } from 'react'
import FileTreePane from './FileTreePane'
import DiffPane from './DiffPane'
import SmartPreview from './SmartPreview'
import VaultPane from './VaultPane'

export type RightPaneType = 'files' | 'diff' | 'preview' | 'vault' | null

interface Props {
  visible: boolean
  type: RightPaneType
  cwd: string
  selectedFile: string
  onSelectFile: (path: string) => void
  onChangeType: (type: RightPaneType) => void
  onClearSelectedFile?: () => void
  onFileInsert?: (path: string) => void
  onResumeSession?: (session: any) => void
}

const MIN_WIDTH = 200
const MAX_WIDTH = 800
const STORAGE_KEY = 'ttmux.rightPanel.width'

export default function RightPanel({ visible, type, cwd, selectedFile, onSelectFile, onChangeType, onClearSelectedFile, onFileInsert, onResumeSession }: Props) {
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
      const dx = e.clientX - startXRef.current  // 反转：向右拖 = 增大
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
        <div className="h-10 flex items-center border-b border-border-subtle bg-sidebar-bg flex-shrink-0">
          <PaneTab label="Files" icon="📁" active={type === 'files'} onClick={() => onChangeType('files')} />
          <PaneTab label="Diff" icon="±" active={type === 'diff'} onClick={() => onChangeType('diff')} />
          <PaneTab label="Vault" icon="🗄" active={type === 'vault'} onClick={() => onChangeType('vault')} />
          <PaneTab label="Preview" icon="👁" active={type === 'preview'} onClick={() => onChangeType('preview')} />
          <div className="flex-1" />
          <button
            onClick={() => onChangeType(null)}
            className="px-3 text-text-muted hover:text-text-primary text-sm"
            title="Close panel"
          >
            ✕
          </button>
        </div>

        {/* 内容 */}
        <div className="flex-1 overflow-hidden">
          {type === 'files' && <FileTreePane rootPath={cwd} onFileSelect={onSelectFile} onFileInsert={onFileInsert} />}
          {type === 'diff' && <DiffPane cwd={cwd} />}
          {type === 'vault' && <VaultPane cwd={cwd} onResumeSession={onResumeSession} />}
          {type === 'preview' && <SmartPreview filePath={selectedFile} onClose={onClearSelectedFile} />}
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
      className={`px-3 h-full text-xs flex items-center gap-1.5 border-b-2 transition-colors ${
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
