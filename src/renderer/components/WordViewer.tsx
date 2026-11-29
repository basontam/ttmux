import React, { useEffect, useState } from 'react'
import * as mammoth from 'mammoth'

interface Props {
  textOnly?:boolean
  filePath: string
}

export default function WordViewer({ filePath,textOnly }: Props) {
  const [html, setHtml] = useState<string>('')
  const [warnings, setWarnings] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>('')

  useEffect(() => {
    setLoading(true)
    setError('')
    setHtml('')
    setWarnings([])

    ;(async () => {
      try {
        const buf = await window.ttmux?.fs?.readFileBuffer(filePath)
        if (!buf) throw new Error('Failed to read file')

        // mammoth 接受 ArrayBuffer
        const rawBuf = buf as unknown as ArrayBuffer
        const arrayBuffer = rawBuf

        const result = textOnly ? await mammoth.extractRawText({arrayBuffer}) : await mammoth.convertToHtml({ arrayBuffer: arrayBuffer as any })
        setHtml(result.value)
        setWarnings(result.messages.filter(m => m.type === 'warning').map(m => m.message).slice(0, 5))
      } catch (e: any) {
        setError(e.message || 'Failed to parse document')
      } finally {
        setLoading(false)
      }
    })()
  }, [filePath,textOnly])

  if (loading) return <div className="p-4 text-text-muted text-sm">Loading document...</div>
  if (error) return <div className="p-4 text-red-400 text-sm">{error}</div>

  if (textOnly) return <pre className="p-3 whitespace-pre-wrap overflow-auto h-full">{html}</pre>
  return (
    <div className="h-full flex flex-col bg-gray-950">
      {warnings.length > 0 && (
        <div className="bg-yellow-900/20 text-yellow-300 text-xs px-3 py-1.5 border-b border-yellow-800/30">
          ⚠ {warnings.length} formatting warning{warnings.length > 1 ? 's' : ''} (some elements may not render perfectly)
        </div>
      )}
      <div
        className="flex-1 overflow-auto px-8 py-6 prose prose-invert prose-sm max-w-none docx-content"
        style={{
          color: '#d4d4d4',
          background: '#0c0c0c',
        }}
      >
        <div
          className="docx-rendered"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
      <style>{`
        .docx-rendered { font-family: 'Segoe UI', 'Microsoft YaHei', sans-serif; line-height: 1.7; }
        .docx-rendered h1, .docx-rendered h2, .docx-rendered h3, .docx-rendered h4, .docx-rendered h5, .docx-rendered h6 {
          color: #ffffff; margin-top: 1.4em; margin-bottom: 0.5em; font-weight: 600;
        }
        .docx-rendered h1 { font-size: 1.8em; border-bottom: 1px solid #333; padding-bottom: 0.3em; }
        .docx-rendered h2 { font-size: 1.5em; }
        .docx-rendered h3 { font-size: 1.25em; }
        .docx-rendered p { margin: 0.6em 0; }
        .docx-rendered a { color: #5b9cf6; text-decoration: underline; }
        .docx-rendered table { border-collapse: collapse; margin: 1em 0; max-width: 100%; }
        .docx-rendered table td, .docx-rendered table th {
          border: 1px solid #444; padding: 0.5em 0.8em;
        }
        .docx-rendered table th { background: #1e1e2e; color: #fff; }
        .docx-rendered img { max-width: 100%; }
        .docx-rendered ul, .docx-rendered ol { padding-left: 1.5em; margin: 0.6em 0; }
        .docx-rendered code { background: #1e1e2e; padding: 0.15em 0.4em; border-radius: 3px; font-family: 'Cascadia Code', monospace; font-size: 0.9em; }
        .docx-rendered blockquote { border-left: 3px solid #555; padding-left: 1em; color: #999; margin: 1em 0; }
        .docx-rendered strong { color: #fff; }
      `}</style>
    </div>
  )
}


