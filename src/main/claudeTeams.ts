// Claude Teams 模式 — 一键启动多分屏 + Agent
import { ipcMain, BrowserWindow } from 'electron'

export function setupClaudeTeamsIPC() {
  ipcMain.handle('teams:start', async (_event, options: { agents: string[]; cwd: string }) => {
    // 通过渲染进程创建多个分屏
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    if (!win) return { ok: false }

    win.webContents.send('teams:setup', {
      agents: options.agents,
      cwd: options.cwd,
    })

    return { ok: true, count: options.agents.length }
  })
}
