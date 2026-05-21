// 会话持久化
import { app } from 'electron'
import { join } from 'path'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs'

export interface SessionData {
  version: number
  workspaces: {
    uuid: string
    name: string
    cwd: string
    splitLayout: any
  }[]
  activeWorkspaceIndex: number
  windowBounds?: { x: number; y: number; width: number; height: number }
}

function getSessionFile() {
  const dir = join(app.getPath('userData'), 'sessions')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return join(dir, 'session.json')
}

export function saveSession(data: SessionData): void {
  try {
    writeFileSync(getSessionFile(), JSON.stringify(data, null, 2), 'utf-8')
  } catch (e) {
    console.error('Failed to save session:', e)
  }
}

export function loadSession(): SessionData | null {
  try {
    const file = getSessionFile()
    if (!existsSync(file)) return null
    return JSON.parse(readFileSync(file, 'utf-8'))
  } catch {
    return null
  }
}
