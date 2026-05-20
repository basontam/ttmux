import React, { useState, useEffect, useCallback } from 'react'

interface DiffHunk {
  oldStart: number
  newStart: number
  lines: DiffLine[]
}

interface DiffLine {
  type: 'add' | 'del' | 'ctx'
  content: string
  oldNo?: number
  newNo?: number
}

interface DiffFile {
  path: string
  oldPath?: string
  status: 'modified' | 'added' | 'deleted' | 'renamed'
  hunks: DiffHunk[]
}

interface Props {
  cwd?: string
}

export default function DiffPane({ cwd }: Props) {
  const [diffFiles, setDiffFiles] = useState<DiffFile[]>([])
  const [selectedPath, setSelectedPath] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>('')

  const loadDiff = useCallback(async () => {
    if (!cwd) {
      setError('No working directory selected')
      setDiffFiles([])
      return
    }

    setLoading(true)
    setError('')
    try {
      if (!window.ttmux?.fs?.gitDiff) {
        setError('Git API not available')
        setLoading(false)
        return
      }

      const output = await window.ttmux.fs.gitDiff(cwd)
      if (!output || !output.trim()) {
        setDiffFiles([])
        setError('No changes (or not a git repository)')
        setLoading(false)
        return
      }

      const parsed = parseGitDiff(output)
      setDiffFiles(parsed)
      if (parsed.length > 0 && !parsed.find(f => f.path === selectedPath)) {
        setSelectedPath(parsed[0].path)
      }
    } catch (e: any) {
      setError(e.message || 'Failed to load diff')
    } finally {
      setLoading(false)
    }
  }, [cwd, selectedPath])

  useEffect(() => {
    loadDiff()
  }, [cwd])

  const activeFile = diffFiles.find(f => f.path === selectedPath) || diffFiles[0]

  return (
    <div className="h-full flex flex-col bg-term-bg">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border-subtle bg-sidebar-bg">
        <span className="text-xs text-text-muted font-medium uppercase tracking-wider">
          Changes {diffFiles.length > 0 && <span className="text-accent">({diffFiles.length})</span>}
        </span>
        <button
          onClick={loadDiff}
          className="text-text-muted hover:text-text-primary p-0.5 rounded"
          title="Refresh"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
        </button>
      </div>

      {/* 状态 */}
      {loading && <div className="px-3 py-2 text-xs text-text-muted">Loading diff...</div>}
      {error && !loading && <div className="px-3 py-2 text-xs text-text-muted">{error}</div>}

      {/* 文件列表 */}
      {diffFiles.length > 0 && (
        <div className="border-b border-border-subtle max-h-40 overflow-y-auto bg-term-bg">
          {diffFiles.map(f => (
            <div
              key={f.path}
              onClick={() => setSelectedPath(f.path)}
              className={`px-3 py-1 text-xs cursor-pointer flex items-center gap-2 ${
                f.path === selectedPath ? 'bg-sidebar-active text-text-primary' : 'text-text-secondary hover:bg-sidebar-hover'
              }`}
            >
              <span className={`w-4 text-center font-mono ${statusColor(f.status)}`}>{statusIcon(f.status)}</span>
              <span className="truncate flex-1">{f.path}</span>
              <span className="text-[10px] text-text-muted">
                {countChanges(f)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Diff content */}
      <div className="flex-1 overflow-auto font-mono text-xs">
        {activeFile?.hunks.map((hunk, hi) => (
          <div key={hi} className="border-b border-border-subtle/50">
            <div className="px-3 py-1 bg-blue-900/20 text-blue-300 text-xs sticky top-0">
              @@ -{hunk.oldStart} +{hunk.newStart} @@
            </div>
            {hunk.lines.map((line, li) => (
              <div
                key={li}
                className={`flex ${
                  line.type === 'add' ? 'bg-green-900/15 text-green-300' :
                  line.type === 'del' ? 'bg-red-900/15 text-red-300' :
                  'text-text-muted'
                }`}
              >
                <span className="w-10 text-right pr-2 py-0.5 text-text-placeholder select-none flex-shrink-0">
                  {line.oldNo || ''}
                </span>
                <span className="w-10 text-right pr-2 py-0.5 text-text-placeholder select-none flex-shrink-0 border-r border-border-subtle">
                  {line.newNo || ''}
                </span>
                <span className="w-4 text-center select-none flex-shrink-0">
                  {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}
                </span>
                <span className="flex-1 whitespace-pre pl-1">{line.content}</span>
              </div>
            ))}
          </div>
        ))}
        {!loading && diffFiles.length === 0 && !error && (
          <div className="px-3 py-4 text-xs text-text-muted text-center">
            No changes detected
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Diff 解析 ───
function parseGitDiff(raw: string): DiffFile[] {
  const files: DiffFile[] = []
  const lines = raw.split('\n')

  let current: DiffFile | null = null
  let currentHunk: DiffHunk | null = null
  let oldLineNo = 0
  let newLineNo = 0

  for (const line of lines) {
    // 文件头：diff --git a/path b/path
    if (line.startsWith('diff --git ')) {
      if (current) files.push(current)
      const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/)
      const path = m ? m[2] : ''
      current = { path, status: 'modified', hunks: [] }
      currentHunk = null
      continue
    }
    if (!current) continue

    // 状态识别
    if (line.startsWith('new file mode')) current.status = 'added'
    else if (line.startsWith('deleted file mode')) current.status = 'deleted'
    else if (line.startsWith('rename from ')) {
      current.status = 'renamed'
      current.oldPath = line.slice('rename from '.length)
    }

    // hunk header: @@ -oldStart,oldCount +newStart,newCount @@
    const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (hunkMatch) {
      currentHunk = {
        oldStart: parseInt(hunkMatch[1], 10),
        newStart: parseInt(hunkMatch[2], 10),
        lines: [],
      }
      current.hunks.push(currentHunk)
      oldLineNo = currentHunk.oldStart
      newLineNo = currentHunk.newStart
      continue
    }
    if (!currentHunk) continue

    // diff 行
    if (line.startsWith('+') && !line.startsWith('+++')) {
      currentHunk.lines.push({ type: 'add', content: line.slice(1), newNo: newLineNo })
      newLineNo++
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      currentHunk.lines.push({ type: 'del', content: line.slice(1), oldNo: oldLineNo })
      oldLineNo++
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({ type: 'ctx', content: line.slice(1), oldNo: oldLineNo, newNo: newLineNo })
      oldLineNo++
      newLineNo++
    }
  }
  if (current) files.push(current)
  return files
}

function statusColor(s: string): string {
  switch (s) {
    case 'added': return 'text-green-400'
    case 'deleted': return 'text-red-400'
    case 'renamed': return 'text-yellow-400'
    default: return 'text-blue-400'
  }
}

function statusIcon(s: string): string {
  switch (s) {
    case 'added': return 'A'
    case 'deleted': return 'D'
    case 'renamed': return 'R'
    default: return 'M'
  }
}

function countChanges(f: DiffFile): string {
  let adds = 0, dels = 0
  for (const h of f.hunks) {
    for (const l of h.lines) {
      if (l.type === 'add') adds++
      else if (l.type === 'del') dels++
    }
  }
  return `+${adds} -${dels}`
}
