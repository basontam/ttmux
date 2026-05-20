import React, { useEffect, useState } from 'react'

interface Props {
  filePath: string
  kind: 'image' | 'video' | 'audio'
}

const MIME_MAP: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4',
}

export default function MediaViewer({ filePath, kind }: Props) {
  const [dataUrl, setDataUrl] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>('')

  useEffect(() => {
    setLoading(true)
    setError('')
    setDataUrl('')

    let cancelled = false
    let createdUrl: string | null = null

    ;(async () => {
      try {
        const buf = await window.ttmux?.fs?.readFileBuffer(filePath)
        if (cancelled) return
        if (!buf) throw new Error('Failed to read file')

        const ext = filePath.split('.').pop()?.toLowerCase() || ''
        const mime = MIME_MAP[ext] || (kind === 'image' ? 'image/png' : 'application/octet-stream')

        // 用 Blob URL 而不是 dataURL（性能更好，尤其大文件）
        const blob = new Blob([buf], { type: mime })
        createdUrl = URL.createObjectURL(blob)
        if (!cancelled) setDataUrl(createdUrl)
      } catch (e: any) {
        if (!cancelled) setError(e.message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
      if (createdUrl) URL.revokeObjectURL(createdUrl)
    }
  }, [filePath, kind])

  if (loading) return <div className="p-4 text-text-muted text-sm">Loading...</div>
  if (error) return <div className="p-4 text-red-400 text-sm">{error}</div>

  if (kind === 'image') {
    return (
      <div className="h-full flex items-center justify-center bg-gray-950 overflow-auto p-4">
        <img
          src={dataUrl}
          alt={filePath}
          className="max-w-full max-h-full object-contain"
          style={{ imageRendering: 'auto' }}
        />
      </div>
    )
  }

  if (kind === 'video') {
    return (
      <div className="h-full flex items-center justify-center bg-black p-4">
        <video src={dataUrl} controls className="max-w-full max-h-full" />
      </div>
    )
  }

  return (
    <div className="h-full flex items-center justify-center bg-term-bg p-4">
      <div className="text-center w-full max-w-md">
        <div className="text-4xl mb-4">🎵</div>
        <div className="text-sm text-text-muted mb-3 truncate">{filePath.split(/[\\/]/).pop()}</div>
        <audio src={dataUrl} controls className="w-full" />
      </div>
    </div>
  )
}

declare global {
  interface Window {
    ttmux: any
  }
}
