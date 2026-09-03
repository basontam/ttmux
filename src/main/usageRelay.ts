// 远端用量带内回传 —— 纯逻辑（不 import electron，便于单测）
// 协议见 src/main/usageRelay.ts
import type { ClaudeState } from './claudeMonitor'

export const MAX_RELAY_JSON = 8192

export interface RelayLimit { used_pct: number | null; resets_at: number | null }

export interface RelayPayload {
  v: 1
  kind: 'status' | 'prompt' | 'pre_tool' | 'post_tool' | 'stop'
  sid: string
  host: string
  cwd: string
  ts: number
  model?: string
  ctx?: {
    used_pct: number | null; size: number | null
    input: number | null; cache_create: number | null; cache_read: number | null
    out_total: number | null
  }
  cost?: number | null
  limits?: { five_hour?: RelayLimit; seven_day?: RelayLimit }
  tool?: string
  todos?: { content: string; status: string }[]
}

const KINDS = new Set(['status', 'prompt', 'pre_tool', 'post_tool', 'stop'])

function cleanStr(v: unknown, max: number): string {
  if (typeof v !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\x00-\x1f\x7f]/g, '').slice(0, max)
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function nonneg(v: unknown): number | null {
  const n = num(v)
  return n != null && n >= 0 ? n : null
}

function pct(v: unknown): number | null {
  const n = num(v)
  return n == null ? null : Math.max(0, Math.min(100, n))
}

function limit(v: unknown): RelayLimit | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  return { used_pct: pct(o.used_pct), resets_at: nonneg(o.resets_at) }
}

export function parseRelayPayload(json: string): RelayPayload | null {
  if (typeof json !== 'string' || json.length === 0 || json.length > MAX_RELAY_JSON) return null
  let o: any
  try { o = JSON.parse(json) } catch { return null }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  if (o.v !== 1 || typeof o.kind !== 'string' || !KINDS.has(o.kind)) return null
  const sid = cleanStr(o.sid, 64)
  if (!sid) return null

  const out: RelayPayload = {
    v: 1,
    kind: o.kind,
    sid,
    host: cleanStr(o.host, 64) || 'remote',
    cwd: cleanStr(o.cwd, 256),
    ts: nonneg(o.ts) ?? 0,
  }
  if (o.model !== undefined) out.model = cleanStr(o.model, 64)
  if (o.ctx && typeof o.ctx === 'object') {
    out.ctx = {
      used_pct: pct(o.ctx.used_pct),
      size: nonneg(o.ctx.size),
      input: nonneg(o.ctx.input),
      cache_create: nonneg(o.ctx.cache_create),
      cache_read: nonneg(o.ctx.cache_read),
      out_total: nonneg(o.ctx.out_total),
    }
  }
  if (o.cost !== undefined) out.cost = nonneg(o.cost)
  if (o.limits && typeof o.limits === 'object') {
    const limits: RelayPayload['limits'] = {}
    const fh = limit(o.limits.five_hour)
    const sd = limit(o.limits.seven_day)
    if (fh) limits.five_hour = fh
    if (sd) limits.seven_day = sd
    if (fh || sd) out.limits = limits
  }
  if (o.tool !== undefined) out.tool = cleanStr(o.tool, 64)
  if (out.kind === 'pre_tool' && out.tool === 'TodoWrite' && Array.isArray(o.todos)) {
    out.todos = o.todos
      .slice(0, 20)
      .filter((t: unknown) => t && typeof t === 'object')
      .map((t: any) => ({ content: cleanStr(t.content, 80), status: cleanStr(t.status, 16) || 'pending' }))
  }
  return out
}

export function applyRelayPayload(state: ClaudeState, p: RelayPayload): void {
  state.source = 'remote'
  state.sessionId = p.sid
  state.host = p.host

  // 用量字段：statusline 缓存经 hook 一并带回，所以不限定 kind；带 ctx 的 payload 视为一次完整用量刷新
  if (p.model) state.model = p.model
  const c = p.ctx
  if (c) {
    if (c.used_pct != null) state.hookUsedPercentage = c.used_pct
    if (c.size != null) {
      state.hookContextWindowSize = c.size
      state.contextLimit = c.size
    }
    const current = (c.input ?? 0) + (c.cache_create ?? 0) + (c.cache_read ?? 0)
    if (current > 0) {
      state.contextTokens = current
      state.inputTokens = c.input ?? 0
    }
    if (c.cache_read != null) state.cacheReadTokens = c.cache_read
    if (c.cache_create != null) state.cacheCreationTokens = c.cache_create
    if (c.out_total != null) state.outputTokens = c.out_total
    // 配额窗口过期后 Claude Code 会不再上报该窗口 → 这里同步清掉，避免陈旧的 5h/7d 一直挂着
    const rl: NonNullable<ClaudeState['rateLimits']> = {}
    if (p.limits?.five_hour?.used_pct != null) {
      rl.fiveHour = { usedPct: p.limits.five_hour.used_pct, resetsAt: p.limits.five_hour.resets_at }
    }
    if (p.limits?.seven_day?.used_pct != null) {
      rl.sevenDay = { usedPct: p.limits.seven_day.used_pct, resetsAt: p.limits.seven_day.resets_at }
    }
    state.rateLimits = (rl.fiveHour || rl.sevenDay) ? rl : undefined
  }
  if (p.cost != null) state.hookCostUsd = p.cost

  switch (p.kind) {
    case 'status':
      break
    case 'prompt':
      state.isWorking = true
      break
    case 'pre_tool':
      state.isWorking = true
      state.currentTool = p.tool || null
      state.toolUseCount += 1
      if (p.tool === 'TodoWrite' && p.todos) state.todos = p.todos
      break
    case 'post_tool':
      state.currentTool = null
      break
    case 'stop':
      state.isWorking = false
      state.currentTool = null
      break
  }
}

const HEREDOC = 'TTMUX_RELAY_EOF'

const DOCKER_CONTAINER_INSTALL = `
# claude 在 Docker 容器内运行 Claude，宿主机的 settings.json 不会被容器读取。
if [ -n "$(printenv TTMUX_RELAY_DOCKER_NETWORK)" ]; then
  if command -v docker >/dev/null 2>&1; then
    ttmux_claude_network="$(printenv TTMUX_RELAY_DOCKER_NETWORK 2>/dev/null || true)"
    ttmux_claude_ids="$(sudo -n docker ps --quiet --filter "network=$ttmux_claude_network" 2>/dev/null)"
    ttmux_claude_count="$(printf '%s\\n' "$ttmux_claude_ids" | sed '/^[[:space:]]*$/d' | wc -l)"
    if [ "$ttmux_claude_count" -eq 1 ]; then
      ttmux_claude_container="$(printf '%s\\n' "$ttmux_claude_ids" | sed '/^[[:space:]]*$/d')"
      ttmux_claude_home="$(sudo -n docker exec --user 1000:1000 "$ttmux_claude_container" sh -lc 'printf %s "$HOME"' 2>/dev/null)"
      if [ -z "$ttmux_claude_home" ]; then ttmux_claude_home=/home/node; fi
      if sudo -n docker exec -i --user 1000:1000 -e HOME="$ttmux_claude_home" "$ttmux_claude_container" sh -lc 'mkdir -p "$HOME/.ttmux" && cat > "$HOME/.ttmux/ttmux-relay.py" && python3 "$HOME/.ttmux/ttmux-relay.py" --install' < ~/.ttmux/ttmux-relay.py; then
        :
      else
        echo "ttmux relay: failed to install inside the claude container" >&2
      fi
    else
      echo "ttmux relay: claude container not found or not unique; run the install command while it is running" >&2
    fi
  else
    echo "ttmux relay: claude found but docker is unavailable; host relay installed only" >&2
  fi
fi
`

/** 生成用户粘贴到远端 shell 的一次性安装命令（heredoc 写脚本 + --install）。 */
export function buildInstallCommand(relaySource: string): string {
  if (relaySource.includes(HEREDOC)) throw new Error('relay source must not contain the heredoc terminator')
  const body = relaySource.endsWith('\n') ? relaySource : relaySource + '\n'
  return `mkdir -p ~/.ttmux && cat > ~/.ttmux/ttmux-relay.py <<'${HEREDOC}'\n${body}${HEREDOC}\npython3 ~/.ttmux/ttmux-relay.py --install\n${DOCKER_CONTAINER_INSTALL}`
}
