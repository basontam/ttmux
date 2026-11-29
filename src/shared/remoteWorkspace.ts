export interface RemoteBinding {
  host: string
  session: string
  root?: string
  identity?: string // tmux server pid, session id and creation time; confirmed by an attached client
  claudeSessionId?: string
}
export interface RemoteStatus {
  phase: 'connecting' | 'connected' | 'waiting' | 'paused'
  reason?: string
  identity?: string
}
export function binding(value: unknown): RemoteBinding {
  const v = value as Partial<RemoteBinding> | null
  if (
    !v ||
    typeof v.host !== 'string' ||
    !/^[a-zA-Z0-9_][a-zA-Z0-9@_.-]{0,254}$/.test(v.host) ||
    typeof v.session !== 'string' ||
    !/^[\p{L}\p{N}_][\p{L}\p{N} '_-]{0,199}$/u.test(v.session)
  )
    throw Error('请输入 SSH 主机别名和准确的 tmux 会话名')
  if (
    v.root &&
    (typeof v.root !== 'string' ||
      !v.root.startsWith('/') ||
      !v.root.split('/').some((p) => p && p !== '.') ||
      v.root.length > 2048 ||
      /[\x00-\x1f]/.test(v.root) ||
      v.root.split('/').includes('..'))
  )
    throw Error('请输入 SSH 宿主机上的项目绝对路径（不能是根目录）')
  if (v.identity && !/^\d+:\$\d+:\d+$/.test(v.identity)) throw Error('无效的 tmux 身份')
  if (v.claudeSessionId && !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v.claudeSessionId))
    throw Error('无效的 Claude 会话 ID')
  return {
    host: v.host,
    session: v.session,
    root: v.root || undefined,
    identity: v.identity || undefined,
    claudeSessionId: v.claudeSessionId || undefined,
  }
}

// Only recognize the published ServerSync envelope. Never reconstruct/replay its create branch on restore.
export function legacyLaunch(command: unknown) {
  if (typeof command !== 'string' || command.length > 32768) return
  const parts = /^ssh -t '([^']+)' '((?:[^']|'')+)'$/.exec(command)
  if (!parts) return
  const script = parts[2].replace(/''/g, "'")
  const target = /^if tmux has-session -t '=([a-z0-9_-]+)' 2>\/dev\/null; then /.exec(script)
  const token = /'serversync-client:([0-9a-f]{32})'/.exec(script)?.[1]
  if (!target || !token) return
  try {
    return { remote: binding({ host: parts[1], session: target[1] }), token, script }
  } catch {
    return
  }
}
