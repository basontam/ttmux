import React, { useEffect, useRef, useState } from 'react'
import type { PaneInfo } from '../App'
import SmartPreview from './SmartPreview'

type Entry = { name: string; kind: 'dir' | 'file' | 'unsupported'; size: number }
export default function RemoteFilesPane({
  pane,
  onRoot,
  previewMode,
  onPreview,
}: {
  pane: PaneInfo
  onRoot: (root: string) => void
  previewMode: boolean
  onPreview: (open: boolean) => void
}) {
  const target = pane.remote!,
    online = pane.remoteStatus?.phase === 'connected',
    api = window.ttmux.remote
  const [root, setRoot] = useState(target.root || ''),
    [edit, setEdit] = useState(!target.root)
  const [path, setPath] = useState(''),
    [offset, setOffset] = useState(0),
    [refresh, reload] = useState(0)
  const [entries, setEntries] = useState<Entry[]>([]),
    [more, setMore] = useState(false)
  const [err, setErr] = useState(''),
    [loading, setLoading] = useState(false)
  const [cache, setCache] = useState<{ name: string; path: string } | null>(null)
  const [progress, setProgress] = useState(''),
    [task, setTask] = useState(false)
  const active = useRef(''),
    list = useRef('')
  useEffect(
    () =>
      api.onProgress((req, n, total) => {
        if (active.current === req) setProgress(total ? Math.round((n / total) * 100) + '%' : '0 B')
      }),
    [],
  )
  const cancel = () => {
    const req = active.current
    active.current = ''
    if (req) void api.cancel(req)
    setTask(false)
    setProgress('')
  }
  useEffect(
    () => () => {
      const req = active.current
      active.current = ''
      if (req) void api.cancel(req)
    },
    [],
  )
  useEffect(() => {
    if (!online || pane.ptyId == null || !target.root || edit) return
    const req = (list.current = crypto.randomUUID())
    setErr('')
    setLoading(true)
    setEntries([])
    setMore(false)
    void api
      .files(pane.ptyId, req, 'list', path, offset)
      .then((r) => {
        if (list.current === req) {
          setEntries(r.entries)
          setMore(r.more)
        }
      })
      .catch((e) => {
        if (list.current === req) setErr(String(e.message))
      })
      .finally(() => {
        if (list.current === req) setLoading(false)
      })
    return () => {
      list.current = ''
      void api.cancel(req)
    }
  }, [pane.ptyId, target.root, online, path, offset, refresh, edit])
  async function transfer(entry: Entry, mode: 'preview' | 'download') {
    if (pane.ptyId == null || !online || active.current) return
    const req = (active.current = crypto.randomUUID()),
      name = path ? path + '/' + entry.name : entry.name
    setErr('')
    setTask(true)
    setProgress(mode === 'preview' ? '读取中' : '下载中')
    try {
      const dest = await api.files(pane.ptyId, req, mode, name)
      if (active.current !== req || !dest) return
      if (mode === 'preview') {
        setCache({ name, path: dest })
        onPreview(true)
      } else setProgress('已下载：' + dest)
    } catch (e) {
      if (active.current === req) setErr(String(e))
    } finally {
      if (active.current === req) {
        active.current = ''
        setTask(false)
      }
    }
  }
  const move = (p: string) => {
    cancel()
    setPath(p)
    setOffset(0)
  }
  return (
    <div className="flex flex-col h-full min-h-0 text-xs">
      <div className="px-3 py-2 border-b border-border-subtle flex items-center gap-2">
        <span className="truncate flex-1" title={target.host + ':' + (target.root || '')}>
          {target.host}:{target.root || '未绑定目录'}/{path}
        </span>
        <button
          disabled={!online}
          onClick={() => {
            cancel()
            setEdit(!edit)
            onPreview(false)
          }}
        >
          目录
        </button>
      </div>
      {edit && (
        <form
          className="flex gap-1 p-2"
          onSubmit={async (e) => {
            e.preventDefault()
            if (pane.ptyId == null) return
            try {
              const next = await api.root(pane.ptyId, root.trim())
              onRoot(next)
              move('')
              setCache(null)
              setEdit(false)
            } catch (e) {
              setErr(String(e))
            }
          }}
        >
          <input
            aria-label="SSH 宿主机项目绝对路径"
            placeholder="SSH 宿主机项目绝对路径"
            className="bg-term-bg p-1 flex-1 min-w-0"
            value={root}
            onChange={(e) => setRoot(e.target.value)}
          />
          <button disabled={!online || !root.trim()}>确认</button>
        </form>
      )}
      {!online && (
        <div className="p-2 text-text-muted" role="status">
          离线{cache || entries.length ? ' · 当前显示缓存' : ''}
        </div>
      )}
      {err && (
        <div className="p-2 text-red-400 break-words" role="alert">
          {err}
        </div>
      )}
      {(task || progress) && (
        <div className="flex justify-between p-2 truncate" role="status">
          {progress}
          {task && <button onClick={cancel}>取消</button>}
        </div>
      )}
      {previewMode && cache ? (
        <div className="flex flex-1 min-h-0 flex-col">
          <button className="p-2 text-left truncate" onClick={() => onPreview(false)}>
            ‹ {cache.name}
          </button>
          <div className="flex-1 min-h-0">
            <SmartPreview key={cache.path} filePath={cache.path} remote onClose={() => onPreview(false)} />
          </div>
        </div>
      ) : (
        !edit && (
          <>
            <div className="flex gap-3 px-3 py-2">
              <button
                disabled={!path || !online}
                onClick={() => move(path.split('/').slice(0, -1).join('/'))}
              >
                上一级
              </button>
              <button disabled={!online} onClick={() => reload((n) => n + 1)}>
                刷新
              </button>
              {loading && online && '读取中…'}
            </div>
            <div className="overflow-auto flex-1">
              {entries.map((entry) => (
                <div key={entry.name} className="flex gap-2 items-center px-3 min-h-7 hover:bg-sidebar-hover">
                  <button
                    className="text-left truncate flex-1"
                    title={entry.name}
                    disabled={!online || entry.kind === 'unsupported' || task}
                    onClick={() =>
                      entry.kind === 'dir'
                        ? move(path ? path + '/' + entry.name : entry.name)
                        : void transfer(entry, 'preview')
                    }
                  >
                    {entry.kind === 'dir' ? '▸ ' : ''}
                    {entry.name}
                  </button>
                  {entry.kind === 'file' && (
                    <button
                      title={'下载 ' + entry.name}
                      aria-label={'下载 ' + entry.name}
                      disabled={task || !online}
                      onClick={() => void transfer(entry, 'download')}
                    >
                      ↓
                    </button>
                  )}
                </div>
              ))}
              {!loading && online && !entries.length && !err && <p className="p-3">空目录</p>}
            </div>
            {(more || offset > 0) && (
              <div className="flex justify-between p-2">
                <button disabled={!offset || !online} onClick={() => setOffset((n) => n - 200)}>
                  上一页
                </button>
                <button disabled={!more || !online} onClick={() => setOffset((n) => n + 200)}>
                  下一页
                </button>
              </div>
            )}
          </>
        )
      )}
    </div>
  )
}
