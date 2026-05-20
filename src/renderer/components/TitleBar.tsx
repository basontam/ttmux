import React from 'react'

declare global {
  interface Window {
    ttmux: {
      window: { minimize: () => void; maximize: () => void; close: () => void }
    }
  }
}

interface Props {
  onSearch?: () => void
}

export default function TitleBar({ onSearch }: Props) {
  return (
    <div className="h-8 bg-surface flex items-center justify-between px-3 select-none border-b border-border-subtle"
         style={{ WebkitAppRegion: 'drag' } as any}>
      {/* 左侧：应用图标+操作按钮 */}
      <div className="flex items-center gap-2 text-xs text-text-muted" style={{ WebkitAppRegion: 'no-drag' } as any}>
        <span className="text-accent-green font-bold text-sm">⬡</span>
        <span className="font-medium text-text-secondary">ttmux</span>
      </div>

      {/* 中央：搜索框（点击打开命令面板） */}
      <div className="flex-1 max-w-md mx-4" style={{ WebkitAppRegion: 'no-drag' } as any}>
        <button
          onClick={onSearch}
          className="w-full flex items-center gap-2 px-3 py-1 rounded-lg bg-sidebar-bg text-text-placeholder text-xs cursor-pointer hover:bg-surface-hover transition-colors"
          title="Open Command Palette (Ctrl+Shift+P)"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <span>Search sessions, agents, files...</span>
          <span className="ml-auto text-[10px] opacity-60">Ctrl+Shift+P</span>
        </button>
      </div>

      {/* 右侧：窗口控制按钮 */}
      <div className="flex items-center gap-1" style={{ WebkitAppRegion: 'no-drag' } as any}>
        <button onClick={() => window.ttmux.window.minimize()}
                className="w-6 h-6 flex items-center justify-center rounded-lg hover:bg-sidebar-hover text-text-muted hover:text-text-primary transition-colors">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="5" y1="12" x2="19" y2="12" /></svg>
        </button>
        <button onClick={() => window.ttmux.window.maximize()}
                className="w-6 h-6 flex items-center justify-center rounded-lg hover:bg-sidebar-hover text-text-muted hover:text-text-primary transition-colors">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="5" y="5" width="14" height="14" rx="2" /></svg>
        </button>
        <button onClick={() => window.ttmux.window.close()}
                className="w-6 h-6 flex items-center justify-center rounded-lg hover:bg-red-500/10 text-text-muted hover:text-red-500 transition-colors">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="6" y1="6" x2="18" y2="18" /><line x1="6" y1="18" x2="18" y2="6" /></svg>
        </button>
      </div>
    </div>
  )
}
