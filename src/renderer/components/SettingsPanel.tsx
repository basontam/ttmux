import React, { useState, useEffect } from 'react'
import { useTheme } from '../App'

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
}

interface Props {
  onClose: () => void
}

export default function SettingsPanel({ onClose }: Props) {
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG)
  const { setTheme } = useTheme()

  useEffect(() => {
    if (window.ttmux?.config?.load) {
      window.ttmux.config.load().then((cfg: any) => {
        if (cfg) setConfig({ ...DEFAULT_CONFIG, ...cfg })
      })
    }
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
              用于 Open Recent 自动恢复会话 (-c) 和 Vault 双击恢复 (--resume)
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


