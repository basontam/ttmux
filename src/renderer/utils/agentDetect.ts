// Agent 检测 — 通过终端输出内容匹配 AI 编码代理
// 检测 "waiting for input" 类型的提示

const AGENT_PATTERNS: [RegExp, string][] = [
  [/claude.*waiting|waiting for your input/i, 'Claude Code'],
  [/codex.*\$\s*$/m, 'Codex'],
  [/gemini.*waiting|gemini>.*$/im, 'Gemini'],
  [/copilot.*waiting/i, 'Copilot'],
  [/codebuddy.*waiting/i, 'CodeBuddy'],
  [/opencode.*\$|opencode>.*$/im, 'OpenCode'],
  [/amp.*waiting/i, 'Amp'],
  [/cursor.*waiting/i, 'Cursor'],
  [/rovo.*waiting/i, 'Rovo Dev'],
  [/factory.*waiting/i, 'Factory'],
  [/qoder.*waiting/i, 'Qoder'],
]

// 节流：每个 pane 每 5 秒最多触发一次
const lastNotifyTime = new Map<string, number>()
const THROTTLE_MS = 5000

export function detectAgent(data: string): string | null {
  for (const [pattern, name] of AGENT_PATTERNS) {
    if (pattern.test(data)) {
      const key = name
      const now = Date.now()
      const last = lastNotifyTime.get(key) || 0
      if (now - last < THROTTLE_MS) return null
      lastNotifyTime.set(key, now)
      return name
    }
  }
  return null
}
