// 配置文件管理 — ~/.ttmux/config.json
import { ipcMain } from 'electron'
import { join } from 'path'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs'
import { homedir } from 'os'

const CONFIG_DIR = join(homedir(), '.ttmux')
const CONFIG_FILE = join(CONFIG_DIR, 'config.json')

export interface Config {
  fontFamily: string
  fontSize: number
  lineHeight: number
  cursorBlink: boolean
  cursorStyle: 'block' | 'underline' | 'bar'
  shell: string
  theme: string
  enableNotifications: boolean
  notificationSound: boolean
  customCommands?: CustomCommand[]
  updateServerUrl?: string
  floatingBallPosition?: { x: number; y: number }
}

export interface CustomCommand {
  id: string
  name: string
  command: string
  description?: string
}

const DEFAULT_CONFIG: Config = {
  fontFamily: '"Cascadia Code", "Microsoft YaHei", Consolas, monospace',
  fontSize: 14,
  lineHeight: 1.2,
  cursorBlink: true,
  cursorStyle: 'block',
  shell: 'auto',
  theme: 'dark',
  enableNotifications: true,
  notificationSound: false,
  customCommands: [],
  updateServerUrl: '',
}

function ensureConfigDir() {
  if (!existsSync(CONFIG_DIR)) mkdirSync(CONFIG_DIR, { recursive: true })
}

export function loadConfig(): Config {
  try {
    ensureConfigDir()
    if (!existsSync(CONFIG_FILE)) {
      writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf-8')
      return DEFAULT_CONFIG
    }
    const raw = readFileSync(CONFIG_FILE, 'utf-8')
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) }
  } catch (e) {
    console.error('Failed to load config:', e)
    return DEFAULT_CONFIG
  }
}

export function saveConfig(config: Partial<Config>): void {
  try {
    ensureConfigDir()
    const current = loadConfig()
    const merged = { ...current, ...config }
    writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2), 'utf-8')
  } catch (e) {
    console.error('Failed to save config:', e)
  }
}

export function setupConfigIPC() {
  ipcMain.handle('config:load', () => loadConfig())
  ipcMain.handle('config:save', (_event, config: Partial<Config>) => {
    saveConfig(config)
    return loadConfig()
  })
  ipcMain.handle('config:path', () => CONFIG_FILE)
}
