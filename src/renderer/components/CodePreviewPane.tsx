import React, { useState, useEffect } from 'react'

interface Props {
  filePath: string
  onClose?: () => void
}

const MAX_PREVIEW_BYTES = 1024 * 1024  // 1MB

export default function CodePreviewPane({ filePath, onClose }: Props) {
  const [lines, setLines] = useState<string[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<number[]>([])
  const [error, setError] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [tooLarge, setTooLarge] = useState(false)

  useEffect(() => {
    if (!filePath) {
      setLines([])
      setError('')
      return
    }

    setLoading(true)
    setError('')
    setTooLarge(false)

    ;(async () => {
      try {
        if (!window.ttmux?.fs?.readFile) {
          setError('File system API not available')
          setLoading(false)
          return
        }

        const content = await window.ttmux.fs.readFile(filePath)

        if (typeof content === 'string' && content.startsWith('Error reading file:')) {
          setError(content)
          setLines([])
        } else if (content.length > MAX_PREVIEW_BYTES) {
          setTooLarge(true)
          setLines(content.slice(0, MAX_PREVIEW_BYTES).split('\n'))
        } else {
          setLines(content.split('\n'))
        }
      } catch (e: any) {
        setError(e.message || 'Failed to read file')
        setLines([])
      } finally {
        setLoading(false)
      }
    })()
  }, [filePath])

  useEffect(() => {
    if (searchQuery) {
      const results = lines
        .map((line, i) => line.toLowerCase().includes(searchQuery.toLowerCase()) ? i : -1)
        .filter(i => i >= 0)
      setSearchResults(results)
    } else {
      setSearchResults([])
    }
  }, [searchQuery, lines])

  const detectedLang = detectLanguage(filePath)
  const fileName = filePath ? filePath.split(/[\\/]/).pop() : ''

  if (!filePath) {
    return (
      <div className="h-full flex items-center justify-center text-text-muted text-sm bg-term-bg">
        <div className="text-center">
          <div className="text-4xl mb-2">👁</div>
          <div>Select a file from the file tree to preview</div>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col bg-term-bg">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border-subtle bg-sidebar-bg">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs text-text-muted font-medium uppercase tracking-wider">Preview</span>
          <span className="text-xs text-text-secondary truncate" title={filePath}>{fileName}</span>
          <span className="text-xs text-accent bg-accent/10 px-1.5 py-0.5 rounded flex-shrink-0">{detectedLang}</span>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <input
            type="text"
            placeholder="Search..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="bg-surface text-xs text-text-secondary px-2 py-1 rounded border border-border-subtle w-28 focus:outline-none focus:border-accent"
          />
          {onClose && (
            <button
              onClick={onClose}
              className="text-text-muted hover:text-text-primary text-sm w-6 h-6 flex items-center justify-center rounded hover:bg-sidebar-hover"
              title="Close current file"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Code content */}
      <div className="flex-1 overflow-auto font-mono text-xs">
        {loading && <div className="p-4 text-text-muted">Loading...</div>}
        {error && <div className="p-4 text-red-400">{error}</div>}
        {tooLarge && (
          <div className="p-2 bg-yellow-900/30 text-yellow-300 text-xs">
            ⚠ File too large, showing first 1 MB
          </div>
        )}
        {!loading && !error && lines.map((line, i) => {
          const isHighlighted = searchResults.includes(i)
          return (
            <div
              key={i}
              className={`flex hover:bg-surface/50 ${isHighlighted ? 'bg-yellow-900/20' : ''}`}
            >
              <span className="w-12 text-right pr-3 py-0.5 text-text-placeholder select-none border-r border-border-subtle flex-shrink-0 bg-sidebar-bg">
                {i + 1}
              </span>
              <span className="px-3 py-0.5 whitespace-pre text-text-secondary flex-1">
                {colorize(line, detectedLang)}
              </span>
            </div>
          )
        })}
      </div>

      {/* Status bar */}
      <div className="h-6 flex items-center justify-between px-3 border-t border-border-subtle bg-sidebar-bg text-xs text-text-muted flex-shrink-0">
        <span>{lines.length} lines</span>
        {searchResults.length > 0 && <span>{searchResults.length} matches</span>}
      </div>
    </div>
  )
}

function detectLanguage(path: string): string {
  if (!path) return 'Text'
  const ext = path.split('.').pop()?.toLowerCase()
  const map: Record<string, string> = {
    ts: 'TypeScript', tsx: 'TSX', js: 'JavaScript', jsx: 'JSX', mjs: 'JS',
    py: 'Python', rs: 'Rust', go: 'Go', java: 'Java', kt: 'Kotlin',
    json: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML', xml: 'XML',
    md: 'Markdown', html: 'HTML', css: 'CSS', scss: 'SCSS', less: 'LESS',
    sh: 'Shell', bash: 'Bash', zsh: 'Zsh', ps1: 'PowerShell', bat: 'Batch',
    c: 'C', cpp: 'C++', h: 'C', hpp: 'C++', cs: 'C#',
    rb: 'Ruby', php: 'PHP', swift: 'Swift', dart: 'Dart',
    sql: 'SQL', vue: 'Vue', svelte: 'Svelte',
  }
  return map[ext || ''] || 'Text'
}

function colorize(line: string, lang: string): React.ReactNode {
  // 注释（最高优先级）
  if (line.trimStart().startsWith('//') || line.trimStart().startsWith('#') || line.trimStart().startsWith('--')) {
    return <span className="text-text-muted italic">{line}</span>
  }
  // import/export
  if (/^\s*(import|export|from|require|use)\s/.test(line)) {
    return <span className="text-purple-400">{line}</span>
  }
  // 函数定义
  if (/^\s*(function|def|fn|func|class|interface|type|struct|enum)\s/.test(line)) {
    return <span className="text-blue-300">{line}</span>
  }
  // 关键字
  if (/^\s*(return|if|else|for|while|switch|case|break|continue|async|await|try|catch)\b/.test(line)) {
    return <span className="text-blue-400">{line}</span>
  }
  return <span>{line}</span>
}
