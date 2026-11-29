import React from 'react'
import CodePreviewPane from './CodePreviewPane'
import ExcelViewer from './ExcelViewer'
import PdfViewer from './PdfViewer'
import MediaViewer from './MediaViewer'
import WordViewer from './WordViewer'
import PptxViewer from './PptxViewer'

interface Props {
  remote?: boolean
  filePath: string
  onClose?: () => void
}

export default function SmartPreview({ remote, filePath, onClose }: Props) {
  if (!filePath) {
    return (
      <div className="h-full flex items-center justify-center text-text-muted text-sm bg-term-bg">
        <div className="text-center">
          <div className="text-4xl mb-2">👁</div>
          <div>Select a file to preview</div>
          <div className="text-[10px] text-text-placeholder mt-2">
            Supported: code, xlsx, pdf, images, video, audio
          </div>
        </div>
      </div>
    )
  }

  const ext = filePath.split('.').pop()?.toLowerCase() || ''
  const fileName = filePath.split(/[\\/]/).pop() || filePath

  // 通用 Header（可关闭按钮）
  const Header = ({ kind, badge }: { kind: string; badge?: string }) => (
    <div className="flex items-center justify-between px-3 py-2 border-b border-border-subtle bg-sidebar-bg flex-shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-xs text-text-muted font-medium uppercase tracking-wider">Preview</span>
        <span className="text-xs text-text-secondary truncate" title={filePath}>{fileName}</span>
        <span className="text-xs text-accent bg-accent/10 px-1.5 py-0.5 rounded flex-shrink-0">{badge || kind}</span>
      </div>
      {onClose && (
        <button
          onClick={onClose}
          className="text-text-muted hover:text-text-primary text-sm w-6 h-6 flex items-center justify-center rounded hover:bg-sidebar-hover flex-shrink-0"
          title="Close current file"
        >✕</button>
      )}
    </div>
  )

  // Excel
  if (['xlsx', 'xls', 'xlsm', 'csv', 'ods'].includes(ext)) {
    return (
      <div className="h-full flex flex-col bg-term-bg">
        <Header kind="Spreadsheet" badge={ext.toUpperCase()} />
        <div className="flex-1 overflow-hidden">
          <ExcelViewer filePath={filePath} />
        </div>
      </div>
    )
  }

  // PDF
  if (ext === 'pdf') {
    return (
      <div className="h-full flex flex-col bg-term-bg">
        <Header kind="PDF" badge="PDF" />
        <div className="flex-1 overflow-hidden">
          <PdfViewer filePath={filePath} />
        </div>
      </div>
    )
  }

  // Word (docx)
  if (ext === 'docx' || ext === 'doc') {
    return (
      <div className="h-full flex flex-col bg-term-bg">
        <Header kind="Document" badge={ext.toUpperCase()} />
        <div className="flex-1 overflow-hidden">
          {ext === 'docx' ? (
            <WordViewer filePath={filePath} textOnly={remote}/>
          ) : (
            <div className="p-6 text-center text-text-muted text-sm">
              <div className="mb-2">⚠ Old .doc format is not supported</div>
              <div className="text-text-placeholder">Please save as .docx in Word and try again.</div>
            </div>
          )}
        </div>
      </div>
    )
  }

  // PowerPoint (pptx)
  if (ext === 'pptx' || ext === 'ppt') {
    return (
      <div className="h-full flex flex-col bg-term-bg">
        <Header kind="Presentation" badge={ext.toUpperCase()} />
        <div className="flex-1 overflow-hidden">
          {ext === 'pptx' ? (
            <PptxViewer filePath={filePath} />
          ) : (
            <div className="p-6 text-center text-text-muted text-sm">
              <div className="mb-2">⚠ Old .ppt format is not supported</div>
              <div className="text-text-placeholder">Please save as .pptx in PowerPoint and try again.</div>
            </div>
          )}
        </div>
      </div>
    )
  }

  // 图片
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif'].includes(ext)) {
    return (
      <div className="h-full flex flex-col bg-term-bg">
        <Header kind="Image" badge={ext.toUpperCase()} />
        <div className="flex-1 overflow-hidden">
          <MediaViewer filePath={filePath} kind="image" />
        </div>
      </div>
    )
  }

  // 视频
  if (['mp4', 'webm', 'mov', 'mkv', 'avi'].includes(ext)) {
    return (
      <div className="h-full flex flex-col bg-term-bg">
        <Header kind="Video" badge={ext.toUpperCase()} />
        <div className="flex-1 overflow-hidden">
          <MediaViewer filePath={filePath} kind="video" />
        </div>
      </div>
    )
  }

  // 音频
  if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'].includes(ext)) {
    return (
      <div className="h-full flex flex-col bg-term-bg">
        <Header kind="Audio" badge={ext.toUpperCase()} />
        <div className="flex-1 overflow-hidden">
          <MediaViewer filePath={filePath} kind="audio" />
        </div>
      </div>
    )
  }

  // 默认 → 文本/代码
  return <CodePreviewPane filePath={filePath} onClose={onClose} />
}
