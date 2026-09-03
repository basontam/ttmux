import React, { useState, useEffect } from 'react'
import { useTheme } from '../App'

interface CustomCommand {
  id: string
  name: string
  command: string
  description?: string
  tags?: string[]
}

interface McpServer {
  name: string
  command: string
  args?: string[]
  enabled: boolean
}

interface Config {
  fontFamily: string
  fontSize: number
  lineHeight: number
  cursorBlink: boolean
  cursorStyle: 'block' | 'underline' | 'bar'
  shell: string
  defaultAgent: string
  theme: string
  enableNotifications: boolean
  notificationSound: boolean
  updateServerUrl?: string
  customCommands?: CustomCommand[]
  mcpServers?: McpServer[]
  // B4：悬浮球（桌宠）设置
  ballDoNotDisturb?: boolean
  ballDndStart?: string
  ballDndEnd?: string
  ballClickThrough?: boolean
  ballSize?: 64 | 96 | 128
}

const DEFAULT_CONFIG: Config = {
  fontFamily: '"Cascadia Code", "Microsoft YaHei", Consolas, monospace',
  fontSize: 14,
  lineHeight: 1.2,
  cursorBlink: true,
  cursorStyle: 'block',
  shell: 'auto',
  defaultAgent: 'claude-internal',
  theme: 'light',
  enableNotifications: true,
  notificationSound: false,
  customCommands: [],
  mcpServers: [],
  ballDoNotDisturb: false,
  ballClickThrough: false,
  ballSize: 64,
}

interface Props {
  onClose: () => void
}

export default function SettingsPanel({ onClose }: Props) {
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG)
  const { setTheme } = useTheme()
  // V6-3：全局热键单独管理 —— 注册可能被系统拒绝，需要独立的即时反馈，
  // 不能混在「保存后统一生效」的 config 表单里
  const [hotkeyInput, setHotkeyInput] = useState('')
  const [hotkeyMsg, setHotkeyMsg] = useState('')
  const [relayStatus, setRelayStatus] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (window.ttmux?.config?.load) {
      window.ttmux.config.load().then((cfg: any) => {
        if (cfg) setConfig({ ...DEFAULT_CONFIG, ...cfg })
      })
    }
    // 读取当前热键状态（configured 是用户配置值，active 表示是否真的注册成功）
    ;(window as any).ttmux?.hotkey?.get?.().then((h: any) => {
      if (!h) return
      setHotkeyInput(h.configured ?? h.accelerator ?? '')
      if (h.configured && !h.active) {
        setHotkeyMsg(`✗ ${h.configured} 注册失败（可能被其他程序占用）`)
      }
    }).catch(() => {})
  }, [])

  const save = async () => {
    if (window.ttmux?.config?.save) {
      await window.ttmux.config.save(config)
    }
    const t = config.theme === 'dark' ? 'dark' : 'light'
    setTheme(t as any)
    // 通知 App 配置已更新（defaultAgent 等）
    window.dispatchEvent(new CustomEvent('ttmux:config-updated', { detail: config }))
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-[600px] max-h-[80vh] bg-term-bg rounded-xl shadow-2xl border border-border-subtle flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-border-subtle">
          <h2 className="text-base font-semibold text-text-primary">Settings</h2>
          <button onClick={onClose} className="text-text-muted hover:text-text-primary transition-colors">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="6" y1="6" x2="18" y2="18" /><line x1="6" y1="18" x2="18" y2="6" /></svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <Section title="Appearance">
            <Field label="Font Family">
              <select
                value={config.fontFamily}
                onChange={e => setConfig({ ...config, fontFamily: e.target.value })}
                className="w-full bg-surface text-text-primary px-3 py-1.5 rounded-lg border border-border-subtle focus:border-accent outline-none text-sm cursor-pointer"
              >
                <option value='"Cascadia Code", "Microsoft YaHei", Consolas, monospace'>Cascadia Code</option>
                <option value='"Fira Code", "Microsoft YaHei", monospace'>Fira Code</option>
                <option value='"JetBrains Mono", "Microsoft YaHei", monospace'>JetBrains Mono</option>
                <option value='Consolas, "Microsoft YaHei", monospace'>Consolas</option>
                <option value='"Source Code Pro", "Microsoft YaHei", monospace'>Source Code Pro</option>
                <option value='"Inconsolata", "Microsoft YaHei", monospace'>Inconsolata</option>
                <option value='"Hack", "Microsoft YaHei", monospace'>Hack</option>
                <option value='"IBM Plex Mono", "Microsoft YaHei", monospace'>IBM Plex Mono</option>
                <option value='"Menlo", "Microsoft YaHei", monospace'>Menlo</option>
                <option value='"Monaco", "Microsoft YaHei", monospace'>Monaco</option>
              </select>
            </Field>
            <Field label="Font Size">
              <input
                type="number"
                min="8"
                max="32"
                value={config.fontSize}
                onChange={e => setConfig({ ...config, fontSize: parseInt(e.target.value) })}
                className="w-24 bg-surface text-text-primary px-3 py-1.5 rounded-lg border border-border-subtle focus:border-accent outline-none text-sm"
              />
            </Field>
            <Field label="Line Height">
              <input
                type="number"
                min="1.0"
                max="2.0"
                step="0.1"
                value={config.lineHeight}
                onChange={e => setConfig({ ...config, lineHeight: parseFloat(e.target.value) })}
                className="w-24 bg-surface text-text-primary px-3 py-1.5 rounded-lg border border-border-subtle focus:border-accent outline-none text-sm"
              />
            </Field>
            <Field label="Theme">
              <select
                value={config.theme}
                onChange={e => setConfig({ ...config, theme: e.target.value })}
                className="bg-surface text-text-primary px-3 py-1.5 rounded-lg border border-border-subtle outline-none text-sm cursor-pointer"
              >
                <option value="light">Warp Light</option>
                <option value="dark">Warp Dark</option>
              </select>
            </Field>
          </Section>

          <Section title="Cursor">
            <Field label="Cursor Style">
              <select
                value={config.cursorStyle}
                onChange={e => setConfig({ ...config, cursorStyle: e.target.value as any })}
                className="bg-surface text-text-primary px-3 py-1.5 rounded-lg border border-border-subtle outline-none text-sm cursor-pointer"
              >
                <option value="block">Block</option>
                <option value="underline">Underline</option>
                <option value="bar">Bar</option>
              </select>
            </Field>
            <Toggle
              label="Cursor Blink"
              value={config.cursorBlink}
              onChange={v => setConfig({ ...config, cursorBlink: v })}
            />
          </Section>

          <Section title="Shell">
            <Field label="Default Shell">
              <select
                value={config.shell}
                onChange={e => setConfig({ ...config, shell: e.target.value })}
                className="bg-surface text-text-primary px-3 py-1.5 rounded-lg border border-border-subtle outline-none text-sm cursor-pointer"
              >
                <option value="auto">Auto-detect</option>
                <option value="pwsh">PowerShell 7+</option>
                <option value="powershell">Windows PowerShell</option>
                <option value="cmd">Command Prompt</option>
              </select>
            </Field>
          </Section>

          <Section title="Default Agent">
            <Field label="Agent Command">
              <select
                value={config.defaultAgent}
                onChange={e => setConfig({ ...config, defaultAgent: e.target.value })}
                className="bg-surface text-text-primary px-3 py-1.5 rounded-lg border border-border-subtle outline-none text-sm cursor-pointer"
              >
                <option value="claude-internal">Claude Code Internal (腾讯内部版)</option>
                <option value="claude">Claude Code (官方版)</option>
                <option value="codex">Codex CLI</option>
                <option value="codex-internal">Codex Internal</option>
                <option value="gemini">Gemini CLI</option>
              </select>
            </Field>
            <div className="text-[10px] text-text-placeholder px-1 mt-1">
              用于 Open Recent 自动恢复会话 (-c) 和 Vault 双击恢复（Claude: --resume，Codex: resume）
            </div>
          </Section>

          <Section title="Notifications">
            <Toggle
              label="Enable System Notifications"
              value={config.enableNotifications}
              onChange={v => setConfig({ ...config, enableNotifications: v })}
            />
            <Toggle
              label="Notification Sound"
              value={config.notificationSound}
              onChange={v => setConfig({ ...config, notificationSound: v })}
            />
          </Section>

          {/* V6-3：Quake 模式全局热键 */}
          <Section title="全局热键">
            <Field label="呼出/收回主窗口">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={hotkeyInput}
                  onChange={e => setHotkeyInput(e.target.value)}
                  placeholder="Alt+Space（留空 = 关闭）"
                  className="flex-1 bg-surface text-text-primary px-3 py-1.5 rounded-lg border border-border-subtle outline-none text-sm placeholder-text-placeholder"
                />
                <button
                  onClick={async () => {
                    setHotkeyMsg('注册中...')
                    try {
                      const r = await (window as any).ttmux?.hotkey?.set(hotkeyInput.trim())
                      if (r?.ok) {
                        setHotkeyMsg(hotkeyInput.trim() ? `✓ 已生效：${r.accelerator}` : '✓ 已关闭')
                      } else {
                        setHotkeyMsg(`✗ ${r?.error || '注册失败'}`)
                      }
                    } catch (e: any) {
                      setHotkeyMsg(`✗ ${e?.message || '注册失败'}`)
                    }
                    setTimeout(() => setHotkeyMsg(''), 5000)
                  }}
                  className="px-3 py-1.5 text-xs bg-accent text-white rounded-lg hover:opacity-90"
                >应用</button>
              </div>
            </Field>
            {hotkeyMsg && (
              <div className={`text-[10px] px-1 mt-1 ${hotkeyMsg.startsWith('✗') ? 'text-red-400' : 'text-green-400'}`}>
                {hotkeyMsg}
              </div>
            )}
            <div className="text-[10px] text-text-placeholder px-1 mt-1">
              全局热键为系统独占，若被输入法/截图工具占用会注册失败并提示。需含修饰键，如 Alt+Space、Ctrl+Shift+Backquote。
            </div>
          </Section>

          {/* B4：悬浮球（桌宠）设置 */}
          <Section title="悬浮球">
            <Toggle
              label="免打扰（只显示角标，不弹审批卡）"
              value={!!config.ballDoNotDisturb}
              onChange={v => setConfig({ ...config, ballDoNotDisturb: v })}
            />
            {config.ballDoNotDisturb && (
              <div className="flex items-center gap-2 px-1 mt-1 mb-1">
                <input
                  type="time"
                  value={config.ballDndStart || ''}
                  onChange={e => setConfig({ ...config, ballDndStart: e.target.value })}
                  className="bg-surface text-text-primary px-2 py-1 rounded border border-border-subtle outline-none text-xs"
                />
                <span className="text-xs text-text-muted">至</span>
                <input
                  type="time"
                  value={config.ballDndEnd || ''}
                  onChange={e => setConfig({ ...config, ballDndEnd: e.target.value })}
                  className="bg-surface text-text-primary px-2 py-1 rounded border border-border-subtle outline-none text-xs"
                />
                <span className="text-[10px] text-text-placeholder">留空 = 全天</span>
              </div>
            )}
            <Toggle
              label="鼠标穿透（不遮挡下层窗口）"
              value={!!config.ballClickThrough}
              onChange={v => setConfig({ ...config, ballClickThrough: v })}
            />
            <div className="text-[10px] text-text-placeholder px-1 mt-1 mb-1">
              穿透开启后球体点不到（含右键菜单），需回到此处关闭。
            </div>
            <Field label="球体大小">
              <select
                value={config.ballSize || 64}
                onChange={e => setConfig({ ...config, ballSize: Number(e.target.value) as 64 | 96 | 128 })}
                className="w-full bg-surface text-text-primary px-3 py-1.5 rounded-lg border border-border-subtle outline-none text-sm"
              >
                <option value={64}>64 px（默认）</option>
                <option value={96}>96 px</option>
                <option value={128}>128 px</option>
              </select>
            </Field>
          </Section>

          {/* 远端用量中继：SSH 到服务器后跑的 Claude Code，把用量经终端流回传 */}
          <Section title="远端用量中继">
            <div className="text-xs text-text-muted leading-relaxed">
              在服务器上装一个中继脚本后，服务器上的 Claude Code 会把上下文占用、成本和 5h/7d 配额经 SSH 终端流回传，状态栏和悬浮球即可显示。
              复制下面的命令，粘贴到已经 ssh 到服务器的终端里执行一次即可。
            </div>
            <button
              onClick={async () => {
                try {
                  const cmd = await window.ttmux.relay.installCommand()
                  await navigator.clipboard.writeText(cmd)
                  setRelayStatus('copied')
                  setTimeout(() => setRelayStatus('idle'), 2000)
                } catch (e) {
                  console.warn('[relay] install command failed:', e)
                  setRelayStatus('failed')
                  setTimeout(() => setRelayStatus('idle'), 2000)
                }
              }}
              className="w-full px-3 py-1.5 text-xs bg-surface text-accent rounded-lg hover:bg-surface-hover border border-dashed border-border-subtle"
            >
              {relayStatus === 'copied' ? '已复制到剪贴板' : relayStatus === 'failed' ? '复制失败（见控制台）' : '复制远端安装命令'}
            </button>
            <div className="text-[10px] text-text-placeholder">
              需要服务器上有 python3；只对交互式 claude 会话生效（<code className="text-accent">claude -p</code> 不回传）。排查：在服务器上设置 <code className="text-accent">TTMUX_RELAY_DEBUG=/tmp/ttmux-relay.log</code> 后重开 claude。卸载：<code className="text-accent">python3 ~/.ttmux/ttmux-relay.py --uninstall</code>。服务器上若在 tmux 里运行 claude，需先在 tmux 里执行 <code className="text-accent">set -g allow-passthrough on</code>。
            </div>
          </Section>

          <Section title="Auto Update">
            <Field label="Update Server">
              <input
                type="text"
                value={config.updateServerUrl || ''}
                onChange={e => setConfig({ ...config, updateServerUrl: e.target.value })}
                placeholder="https://updates.example.invalid/ttmux"
                className="w-full bg-surface text-text-primary px-3 py-1.5 rounded-lg border border-border-subtle outline-none text-sm placeholder-text-placeholder"
              />
            </Field>
            <div className="text-[10px] text-text-placeholder px-1 mt-1">
              留空则不检测更新。配置内网更新服务器地址后，启动时自动检测新版本。
            </div>
            <button
              onClick={async () => {
                const btn = document.getElementById('update-check-btn')
                if (btn) btn.textContent = '检测中...'
                try {
                  const result = await window.ttmux?.updater?.check()
                  if (result?.status === 'up-to-date') {
                    if (btn) { btn.textContent = `✓ 已是最新版本 (v${result.version})`; setTimeout(() => { if (btn) btn.textContent = '立即检测' }, 3000) }
                  } else if (result?.status === 'no-url') {
                    if (btn) { btn.textContent = '⚠ 未配置更新服务器'; setTimeout(() => { if (btn) btn.textContent = '立即检测' }, 3000) }
                  } else if (result?.status === 'error') {
                    if (btn) { btn.textContent = `✗ ${result.message || '检测失败'}`; setTimeout(() => { if (btn) btn.textContent = '立即检测' }, 3000) }
                  } else if (result?.status === 'available') {
                    if (btn) btn.textContent = '立即检测'
                  }
                } catch {
                  if (btn) { btn.textContent = '✗ 检测失败'; setTimeout(() => { if (btn) btn.textContent = '立即检测' }, 3000) }
                }
              }}
              id="update-check-btn"
              className="mt-2 px-3 py-1 text-xs bg-surface-hover text-text-primary rounded hover:bg-border-subtle transition-colors"
            >
              立即检测
            </button>
          </Section>

          <Section title="Skills / Custom Commands">
            <div className="space-y-2">
              {(config.customCommands || []).map((cmd, idx) => (
                <div key={cmd.id || idx} className="flex items-center gap-2 bg-surface rounded-lg p-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-xs text-text-primary font-medium truncate">{cmd.name}</div>
                    <div className="text-[10px] text-text-muted font-mono truncate">{cmd.command}</div>
                    {cmd.description && <div className="text-[10px] text-text-placeholder truncate">{cmd.description}</div>}
                  </div>
                  <button
                    onClick={() => {
                      const cmds = [...(config.customCommands || [])]
                      cmds.splice(idx, 1)
                      setConfig({ ...config, customCommands: cmds })
                    }}
                    className="text-red-400 hover:text-red-300 text-xs px-1"
                  >✕</button>
                </div>
              ))}
              <button
                onClick={() => {
                  const name = prompt('Skill name:')
                  if (!name) return
                  const command = prompt('Command template:')
                  if (!command) return
                  const description = prompt('Description (optional):') || ''
                  const cmds = [...(config.customCommands || []), { id: crypto.randomUUID(), name, command, description }]
                  setConfig({ ...config, customCommands: cmds })
                }}
                className="w-full px-3 py-1.5 text-xs bg-surface text-accent rounded-lg hover:bg-surface-hover border border-dashed border-border-subtle"
              >
                + Add Skill
              </button>
              <div className="text-[10px] text-text-placeholder px-1 mt-1">
                Commands support template variables: <code className="text-accent">{'{{cwd}}'}</code> (workspace dir), <code className="text-accent">{'{{file}}'}</code> (selected file), <code className="text-accent">{'{{selection}}'}</code> (terminal selection)
              </div>
              <div className="flex gap-2 mt-1">
                <button
                  onClick={() => {
                    const data = JSON.stringify(config.customCommands || [], null, 2)
                    navigator.clipboard.writeText(data)
                  }}
                  className="text-[10px] text-text-muted hover:text-accent"
                >Export to clipboard</button>
                <button
                  onClick={async () => {
                    const text = prompt('Paste skills JSON:')
                    if (!text) return
                    try {
                      const imported = JSON.parse(text)
                      if (Array.isArray(imported)) {
                        setConfig({ ...config, customCommands: [...(config.customCommands || []), ...imported] })
                      }
                    } catch { alert('Invalid JSON') }
                  }}
                  className="text-[10px] text-text-muted hover:text-accent"
                >Import from clipboard</button>
              </div>
            </div>
          </Section>

          <Section title="MCP Servers">
            <div className="space-y-2">
              {(config.mcpServers || []).map((srv, idx) => (
                <div key={idx} className="flex items-center gap-2 bg-surface rounded-lg p-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-xs text-text-primary font-medium truncate">{srv.name}</div>
                    <div className="text-[10px] text-text-muted font-mono truncate">{srv.command} {(srv.args || []).join(' ')}</div>
                  </div>
                  <button
                    onClick={() => {
                      const servers = [...(config.mcpServers || [])]
                      servers[idx] = { ...servers[idx], enabled: !servers[idx].enabled }
                      setConfig({ ...config, mcpServers: servers })
                    }}
                    className={`text-[10px] px-2 py-0.5 rounded ${srv.enabled ? 'bg-green-900/30 text-green-400' : 'bg-red-900/30 text-red-400'}`}
                  >{srv.enabled ? 'ON' : 'OFF'}</button>
                  <button
                    onClick={() => {
                      const servers = [...(config.mcpServers || [])]
                      servers.splice(idx, 1)
                      setConfig({ ...config, mcpServers: servers })
                    }}
                    className="text-red-400 hover:text-red-300 text-xs px-1"
                  >✕</button>
                </div>
              ))}
              <button
                onClick={() => {
                  const name = prompt('Server name (e.g. postgres, filesystem):')
                  if (!name) return
                  const command = prompt('Command (e.g. npx, node):')
                  if (!command) return
                  const argsStr = prompt('Args (space-separated, optional):') || ''
                  const args = argsStr.trim() ? argsStr.trim().split(/\s+/) : []
                  const servers = [...(config.mcpServers || []), { name, command, args, enabled: true }]
                  setConfig({ ...config, mcpServers: servers })
                }}
                className="w-full px-3 py-1.5 text-xs bg-surface text-accent rounded-lg hover:bg-surface-hover border border-dashed border-border-subtle"
              >
                + Add MCP Server
              </button>
            </div>
            <div className="text-[10px] text-text-placeholder px-1 mt-2">
              MCP servers extend Claude's tool capabilities. Configure servers like filesystem, postgres, etc.
            </div>
          </Section>
        </div>

        <div className="flex items-center justify-end px-6 py-4 border-t border-border-subtle">
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-1.5 text-sm text-text-muted hover:text-text-primary rounded-lg hover:bg-surface-hover transition-colors">Cancel</button>
            <button onClick={save} className="px-4 py-1.5 text-sm bg-accent text-white rounded-lg hover:opacity-90 transition-opacity">Save</button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-xs font-semibold text-accent-green uppercase tracking-wider mb-3">{title}</h3>
      <div className="space-y-3 pl-1">{children}</div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4">
      <label className="text-sm text-text-secondary w-32">{label}</label>
      <div className="flex-1">{children}</div>
    </div>
  )
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-4">
      <label className="text-sm text-text-secondary flex-1">{label}</label>
      <button
        onClick={() => onChange(!value)}
        className={`w-10 h-5 rounded-full transition-colors relative ${value ? 'bg-accent' : 'bg-border-subtle'}`}
      >
        <div className={`w-4 h-4 bg-white rounded-full absolute top-0.5 transition-transform shadow-sm ${value ? 'translate-x-5' : 'translate-x-0.5'}`} />
      </button>
    </div>
  )
}


