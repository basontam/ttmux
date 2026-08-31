import React, { useState, useEffect } from 'react'

interface UpdateInfo {
  version: string
  releaseNotes: string
  releaseDate: string
}

type UpdateState = 'idle' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error'

export default function UpdateBar() {
  const [state, setState] = useState<UpdateState>('idle')
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    if (!window.ttmux?.updater) return

    const unsubAvailable = window.ttmux.updater.onAvailable((updateInfo) => {
      setInfo(updateInfo)
      setState('available')
      setDismissed(false)
    })

    const unsubProgress = window.ttmux.updater.onProgress((data) => {
      setProgress(data.percent)
    })

    const unsubDownloaded = window.ttmux.updater.onDownloaded(() => {
      setState('downloaded')
    })

    const unsubError = window.ttmux.updater.onError((data) => {
      setState('error')
      setError(data.message)
    })

    return () => {
      unsubAvailable()
      unsubProgress()
      unsubDownloaded()
      unsubError()
    }
  }, [])

  const handleUpdate = async () => {
    setState('downloading')
    setProgress(0)
    await window.ttmux.updater.download()
  }

  const handleInstall = () => {
    setState('installing')
    window.ttmux.updater.install()
  }

  const handleDismiss = () => {
    setDismissed(true)
  }

  if (state === 'idle' || dismissed) return null

  return (
    <div className="mx-2 mb-2 p-2 rounded-lg bg-accent/5 border border-accent/20 text-xs">
      {/* 标题行 */}
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-accent flex-shrink-0">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          {state === 'available' && (
            <span className="text-text-primary truncate">v{info?.version} 可用</span>
          )}
          {state === 'downloading' && (
            <span className="text-text-primary truncate">下载中 {progress}%</span>
          )}
          {state === 'downloaded' && (
            <span className="text-text-primary truncate">下载完成</span>
          )}
          {state === 'installing' && (
            <span className="text-text-primary truncate">安装中...</span>
          )}
          {state === 'error' && (
            <span className="text-red-400 truncate">更新失败</span>
          )}
        </div>
        {(state === 'available' || state === 'error') && (
          <button onClick={handleDismiss} className="text-text-muted hover:text-text-primary flex-shrink-0" tabIndex={-1}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
      </div>

      {/* 进度条 */}
      {state === 'downloading' && (
        <div className="mt-1.5 h-1 bg-surface-hover rounded-full overflow-hidden">
          <div className="h-full bg-accent rounded-full transition-all duration-300" style={{ width: `${progress}%` }} />
        </div>
      )}

      {/* 更新说明 */}
      {state === 'available' && info?.releaseNotes && (
        <div className="mt-1 text-[10px] text-text-placeholder truncate">{info.releaseNotes}</div>
      )}

      {/* 操作按钮 */}
      <div className="mt-1.5">
        {state === 'available' && (
          <button
            onClick={handleUpdate}
            className="w-full py-1 text-[11px] font-medium bg-accent text-white rounded hover:bg-accent/80 transition-colors"
            tabIndex={-1}
          >
            立即更新
          </button>
        )}
        {state === 'downloaded' && (
          <button
            onClick={handleInstall}
            className="w-full py-1 text-[11px] font-medium bg-green-600 text-white rounded hover:bg-green-500 transition-colors"
            tabIndex={-1}
          >
            安装并重启
          </button>
        )}
        {state === 'error' && (
          <button
            onClick={handleUpdate}
            className="w-full py-1 text-[11px] font-medium bg-surface-hover text-text-primary rounded hover:bg-border-subtle transition-colors"
            tabIndex={-1}
          >
            重试
          </button>
        )}
      </div>
    </div>
  )
}
