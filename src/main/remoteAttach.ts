import { randomUUID } from 'crypto'
import { execFile } from 'child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { IPty } from 'node-pty'
import { binding, legacyLaunch, type RemoteBinding, type RemoteStatus } from '../shared/remoteWorkspace'

function findSshExecutable(): string {
  if (process.platform !== 'win32') return 'ssh'
  const root = process.env.SystemRoot
  if (root) {
    const systemSsh = join(root, 'System32', 'OpenSSH', 'ssh.exe')
    if (existsSync(systemSsh)) return systemSsh
  }
  // ConPTY requires the .exe suffix even when OpenSSH is on PATH.
  return 'ssh.exe'
}
export const sshExecutable = findSshExecutable()

export const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'"
export const sshArgs = (host: string, tty: boolean) => [
  tty ? '-tt' : '-T',
  '-o',
  'BatchMode=yes',
  '-o',
  'StrictHostKeyChecking=yes',
  '-o',
  'ConnectTimeout=6',
  '-o',
  'ServerAliveInterval=5',
  '-o',
  'ServerAliveCountMax=2',
  '--',
  host,
]
const fmt = '#{pid}:#{session_id}:#{session_created}'
const listSessions = [
  'export LC_ALL=C',
  'sessions=$(tmux list-sessions -F ' + quote(fmt + ' #{session_name}') + ' 2>&1) && { printf "%s\\n" "$sessions"; exit 0; }',
  'case "$sessions" in "no server running on "*|"error connecting to "*" (No such file or directory)") exit 0;; *) exit 1;; esac',
].join('; ')

export function resolveSession(target: RemoteBinding, listing: string): RemoteBinding | undefined {
  const suffix = target.claudeSessionId && '--' + target.claudeSessionId.toLowerCase()
  const matches: RemoteBinding[] = []
  for (const row of listing.split(/\r?\n/)) {
    if (!row) continue
    const match = /^(\d+:\$\d+:\d+) (.+)$/.exec(row)
    if (!match) throw Error('远端 tmux 会话列表格式异常')
    const [, identity, session] = match
    if (session === target.session || (suffix && session.toLowerCase().endsWith(suffix))) {
      matches.push({ ...target, session, identity })
    }
  }
  if (target.identity) {
    const pinned = matches.find(row => row.identity === target.identity)
    if (!pinned && matches.length) throw Error('原 tmux 已更换，请重新选择会话')
    return pinned
  }
  if (matches.length > 1) throw Error('多个 tmux 匹配所选 Claude 会话，请明确选择')
  return matches[0]
}
export function attachScript(b: RemoteBinding, token: string) {
  return [
    'tmux has-session -t ' + quote('=' + b.session) + ' 2>/dev/null || exit 44',
    'snapshot=$(tmux display-message -p -t ' +
      quote('=' + b.session + ':') +
      ' ' +
      quote(fmt) +
      ') || exit 44',
    'case "$snapshot" in *:\\$*:*) ;; *) exit 44;; esac',
    ...(b.identity ? ['[ "$snapshot" = ' + quote(b.identity) + ' ] || exit 45'] : []),
    'sid=${snapshot#*:}; sid=${sid%:*}',
    'exec sh -c ' +
      quote('tmux attach-session -t "$1"; rc=$?; exit "$rc"') +
      ' ' +
      quote('serversync-client:' + token) +
      ' "$sid"',
  ].join('; ')
}

// Linux tmux may rewrite its own argv. Match the token on THIS attached client's parent.
export function proofScript(b: RemoteBinding, token: string) {
  return (
    'for n in 1 2 3 4 5 6 7 8; do tmux list-clients -F ' +
    quote('#{client_pid} ' + fmt + ' #{session_name}') +
    ' 2>/dev/null | ' +
    'while IFS=" " read -r p identity name; do [ "$name" = ' +
    quote(b.session) +
    ' ] || continue; ' +
    'case "$p" in ""|*[!0-9]*) continue;; esac; parent=$(ps -o ppid= -p "$p" | tr -d " "); ' +
    'case "$parent" in ""|*[!0-9]*) continue;; esac; grep -Fzxq -- ' +
    quote('serversync-client:' + token) +
    ' "/proc/$parent/cmdline" && { printf "%s %s\\n" ' +
    quote(token) +
    ' "$identity"; break; }; done | ' +
    'grep -F -- ' +
    quote(token + ' ') +
    ' && exit 0; sleep 0.5; done; exit 1'
  )
}
export function verifyProof(output: string, token: string, expected?: string) {
  const rows = output.trim().split(/\r?\n/)
  const identity = rows[0]?.split(' ')[1]
  return identity &&
    /^\d+:\$\d+:\d+$/.test(identity) &&
    (!expected || identity === expected) &&
    rows.every((row) => row === token + ' ' + identity)
    ? identity
    : undefined
}
const tickets = new Map<string, NonNullable<ReturnType<typeof legacyLaunch>>>()
export function issueLaunchTicket(cmd: unknown) {
  const launch = legacyLaunch(cmd)
  if (!launch) return
  const id = randomUUID()
  tickets.set(id, launch)
  setTimeout(() => tickets.delete(id), 30000).unref()
  return id
}

export type AttachDeps = {
  spawn: (
    args: string[],
    cols: number,
    rows: number,
  ) => Pick<IPty, 'onData' | 'onExit' | 'kill' | 'resize' | 'write'>
  probe: (args: string[], signal: AbortSignal) => Promise<string>
}
export const probe: AttachDeps['probe'] = (args, signal) =>
  new Promise((resolve, reject) =>
    execFile(sshExecutable, args, { timeout: 14000, maxBuffer: 256 * 1024, windowsHide: true, signal }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    ),
  )

type Job = { run: () => Promise<void>; priority: boolean }
const queue: Job[] = []
let busy = false
function pump() {
  if (busy || !queue.length) return
  busy = true
  const i = queue.findIndex((j) => j.priority)
  void queue
    .splice(i < 0 ? 0 : i, 1)[0]
    .run()
    .finally(() => {
      busy = false
      pump()
    })
}
export class RemoteAttach {
  readonly lifetime = new AbortController()
  preferred = false
  status: RemoteStatus = { phase: 'waiting' }
  private job?: Job
  private proc?: ReturnType<AttachDeps['spawn']>
  private timer?: ReturnType<typeof setTimeout>
  private check?: AbortController
  private stopped = false
  private retries = 0
  private first?: ReturnType<typeof legacyLaunch>
  private resolving = false
  private clientToken?: string
  connectedSession?: string
  constructor(
    readonly target: RemoteBinding,
    private deps: AttachDeps,
    private output: (s: string) => void,
    private update: (s: RemoteStatus) => void,
    private cols: number,
    private rows: number,
    ticket?: string,
  ) {
    this.target = binding(target)
    if (ticket) {
      const t = tickets.get(ticket)
      tickets.delete(ticket)
      if (!t || t.remote.host !== target.host || t.remote.session !== target.session)
        throw Error('启动请求已失效')
      this.first = t
    }
  }
  private state(phase: RemoteStatus['phase'], reason?: string) {
    this.status = { phase, reason, identity: this.target.identity, clientToken: this.clientToken }
    this.update(this.status)
  }
  request(priority = false) {
    if (this.stopped || this.proc || this.resolving) return
    clearTimeout(this.timer)
    if (this.job) {
      this.job.priority ||= priority
      return
    }
    const token = this.first?.token ?? randomUUID().replace(/-/g, '')
    this.clientToken = token
    this.state('connecting')
    this.job = {
      priority: priority || this.preferred,
      run: async () => {
        this.job = undefined
        if (!this.stopped) await this.connect(token)
      },
    }
    queue.push(this.job)
    pump()
  }
  private lost(code: number, diagnostic: string) {
    if (this.stopped) return
    const reason =
      code === 44
        ? '原 tmux 不存在'
        : code === 45
          ? '同名 tmux 已更换'
          : code === 0
            ? '已主动断开'
            : /host key verification|identification has changed/i.test(diagnostic)
              ? '请核对 SSH 主机指纹'
              : /permission denied|authentication failed/i.test(diagnostic)
                ? '请检查 SSH 认证'
                : undefined
    if (reason || code !== 255) {
      this.state('paused', reason || '未能接回原 tmux')
      return
    }
    this.state('waiting', '网络断开')
    this.timer = setTimeout(() => this.request(), Math.min(60000, 1500 * 2 ** Math.min(6, this.retries++)))
  }
  private async connect(token: string) {
    const first = this.first
    this.first = undefined
    let selected = this.target
    let script = first?.script
    if (this.target.claudeSessionId) {
      this.resolving = true
      try {
        const listing = await this.deps.probe([...sshArgs(this.target.host, false), listSessions], this.lifetime.signal)
        if (this.stopped) return
        const existing = resolveSession(this.target, listing)
        if (existing) {
          selected = existing
          script = undefined // Attach to the live session, including on an explicit ServerSync launch.
        } else if (!first || this.target.identity) {
          this.state('paused', '未找到所选 Claude 会话对应的远端 tmux')
          return
        }
      } catch (e) {
        if (this.stopped) return
        const err = e as Error & { code?: number | string; killed?: boolean }
        if (err.code === 255 || err.killed) this.lost(255, err.message)
        else this.state('paused', err.code != null ? '无法读取远端 tmux 会话列表' : err.message)
        return
      } finally {
        this.resolving = false
      }
    }
    let proc: ReturnType<AttachDeps['spawn']>
    try {
      proc = this.deps.spawn(
        [...sshArgs(this.target.host, true), script ?? attachScript(selected, token)],
        this.cols,
        this.rows,
      )
    } catch {
      this.state('paused', '无法启动 OpenSSH')
      return
    }
    this.proc = proc
    const check = (this.check = new AbortController())
    let diagnostic = ''
    proc.onData((data) => {
      if (this.proc !== proc) return
      if (this.status.phase === 'connecting') diagnostic = (diagnostic + data).slice(-2000)
      this.output(data)
    })
    proc.onExit(({ exitCode }) => {
      if (this.proc !== proc) return
      this.proc = undefined
      check.abort()
      this.lost(exitCode, diagnostic)
    })
    let identity: string | undefined
    let transient = false
    try {
      identity = verifyProof(
        await this.deps.probe(
          [...sshArgs(this.target.host, false), proofScript(selected, token)],
          check.signal,
        ),
        token,
        selected.identity,
      )
    } catch (e) {
      const err = e as { code?: number | string; killed?: boolean }
      transient = err.code === 255 || !!err.killed
    }
    if (this.proc !== proc || this.stopped) return
    if (identity) {
      diagnostic = ''
      this.target.identity = identity
      this.connectedSession = selected.session
      this.retries = 0
      this.state('connected')
      return
    }
    // Never expose an unverified terminal to input or leave a second client behind.
    this.proc = undefined
    proc.kill()
    this.lost(transient ? 255 : 1, diagnostic)
  }
  write(s: string) {
    if (this.status.phase === 'connected') this.proc?.write(s)
  }
  resize(c: number, r: number) {
    this.cols = c
    this.rows = r
    this.proc?.resize(c, r)
  }
  close() {
    this.lifetime.abort()
    this.stopped = true
    clearTimeout(this.timer)
    this.check?.abort()
    if (this.job) {
      const i = queue.indexOf(this.job)
      if (i >= 0) queue.splice(i, 1)
      this.job = undefined
    }
    const proc = this.proc
    this.proc = undefined
    proc?.kill()
  }
}
