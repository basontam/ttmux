import React from 'react'
import type { SplitNode, PaneInfo } from '../App'
import TerminalPane from './TerminalPane'
import BrowserPane from './BrowserPane'

interface Props {
  node: SplitNode
  panes: Map<number, PaneInfo>
  activePaneId: number
  onFocus: (paneId: number) => void
  onNotification: (paneId: number, title: string, body: string, agent?: string) => void
  onUrlDetected?: (paneId: number, url: string, reason: 'localhost' | 'oauth' | 'other') => void
  onOpenBrowser?: (sourcePaneId: number) => void
  onSplitPane?: (sourcePaneId: number, direction: 'horizontal' | 'vertical') => void
  onClosePane?: (paneId: number) => void
  onConvertToTerminal?: (paneId: number) => void
  /** 当前工作区是否只剩一个 pane（用于禁用关闭按钮） */
  isSinglePane?: boolean
}

export default function SplitContainer(props: Props) {
  const { node, panes, activePaneId, onFocus, onNotification, onUrlDetected,
          onOpenBrowser, onSplitPane, onClosePane, onConvertToTerminal,
          isSinglePane } = props

  if (node.type === 'leaf') {
    const pane = panes.get(node.paneId)
    if (!pane) return <div className="bg-term-bg flex-1" />

    const isActive = pane.id === activePaneId
    return (
      <div
        className={`flex-1 h-full w-full flex flex-col ${isActive ? 'ring-1 ring-accent/30' : ''}`}
        onClick={() => onFocus(pane.id)}
      >
        <PaneHeader
          pane={pane}
          canClose={!isSinglePane}
          onOpenBrowser={() => onOpenBrowser?.(pane.id)}
          onSplit={(dir) => onSplitPane?.(pane.id, dir)}
          onClose={() => onClosePane?.(pane.id)}
          onConvertToTerminal={() => onConvertToTerminal?.(pane.id)}
        />

        <div className="flex-1 relative overflow-hidden">
          {pane.type === 'terminal' ? (
            <TerminalPane
              pane={pane}
              onNotification={(title, body, agent) => onNotification(pane.id, title, body, agent)}
              onUrlDetected={(url, reason) => onUrlDetected?.(pane.id, url, reason)}
            />
          ) : (
            <BrowserPane url={pane.url || 'about:blank'} />
          )}
        </div>
      </div>
    )
  }

  const flexDir = node.direction === 'horizontal' ? 'flex-row' : 'flex-col'
  const firstSize = `${node.ratio * 100}%`
  const secondSize = `${(1 - node.ratio) * 100}%`

  return (
    <div className={`flex ${flexDir} h-full w-full`}>
      <div style={{ flexBasis: firstSize }} className="flex overflow-hidden">
        <SplitContainer {...props} node={node.first} />
      </div>
      <div className={`${node.direction === 'horizontal' ? 'w-px' : 'h-px'} bg-surface-hover flex-shrink-0`} />
      <div style={{ flexBasis: secondSize }} className="flex overflow-hidden">
        <SplitContainer {...props} node={node.second} />
      </div>
    </div>
  )
}

// ─── Pane 顶部工具栏 ───
function PaneHeader({
  pane, canClose, onOpenBrowser, onSplit, onClose, onConvertToTerminal,
}: {
  pane: PaneInfo
  canClose: boolean
  onOpenBrowser: () => void
  onSplit: (dir: 'horizontal' | 'vertical') => void
  onClose: () => void
  onConvertToTerminal: () => void
}) {
  const isTerminal = pane.type === 'terminal'

  return (
    <div className="h-7 flex items-center px-2 bg-sidebar-bg border-b border-border-subtle flex-shrink-0 select-none">
      {/* Pane 类型图标 + 标题 */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        <span className="text-xs flex-shrink-0">
          {isTerminal ? (
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-accent">
              <polyline points="4 17 10 11 4 5" />
              <line x1="12" y1="19" x2="20" y2="19" />
            </svg>
          ) : (
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-blue-400">
              <circle cx="12" cy="12" r="10" />
              <line x1="2" y1="12" x2="22" y2="12" />
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
            </svg>
          )}
        </span>
        <span className="text-xs text-text-muted truncate">
          {pane.title || (isTerminal ? 'Terminal' : 'Browser')}
        </span>
      </div>

      {/* 工具按钮（hover 显示） */}
      <div className="flex items-center gap-0.5 flex-shrink-0">
        {/* 浏览器/终端切换 — Mac cmux 同款 🌐 */}
        {isTerminal ? (
          <button
            onClick={(e) => { e.stopPropagation(); onOpenBrowser() }}
            className="w-6 h-6 flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-sidebar-hover rounded"
            title="Open browser in split"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="2" y1="12" x2="22" y2="12" />
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
            </svg>
          </button>
        ) : (
          <button
            onClick={(e) => { e.stopPropagation(); onConvertToTerminal() }}
            className="w-6 h-6 flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-sidebar-hover rounded"
            title="Switch to terminal"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="4 17 10 11 4 5" />
              <line x1="12" y1="19" x2="20" y2="19" />
            </svg>
          </button>
        )}

        {/* 水平分屏 */}
        <button
          onClick={(e) => { e.stopPropagation(); onSplit('horizontal') }}
          className="w-6 h-6 flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-sidebar-hover rounded"
          title="Split horizontally (Ctrl+Shift+D)"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="1" />
            <line x1="12" y1="3" x2="12" y2="21" />
          </svg>
        </button>

        {/* 垂直分屏 */}
        <button
          onClick={(e) => { e.stopPropagation(); onSplit('vertical') }}
          className="w-6 h-6 flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-sidebar-hover rounded"
          title="Split vertically (Ctrl+Shift+E)"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="1" />
            <line x1="3" y1="12" x2="21" y2="12" />
          </svg>
        </button>

        {/* 关闭 */}
        <button
          onClick={(e) => { e.stopPropagation(); if (canClose) onClose() }}
          disabled={!canClose}
          className={`w-6 h-6 flex items-center justify-center rounded ${
            canClose
              ? 'text-text-muted hover:text-red-400 hover:bg-sidebar-hover'
              : 'text-gray-700 cursor-not-allowed opacity-30'
          }`}
          title={canClose ? 'Close pane' : 'Cannot close the only remaining pane'}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
    </div>
  )
}
