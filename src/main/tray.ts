// 系统托盘 — 后台运行 + 快速操作
import { Tray, Menu, BrowserWindow, app, nativeImage } from 'electron'
import { join } from 'path'

let tray: Tray | null = null

export function createTray(getMainWindow: () => BrowserWindow | null) {
  // 使用空图标（生产应放真实图标）
  const icon = nativeImage.createEmpty()
  tray = new Tray(icon)

  tray.setToolTip('ttmux — AI Terminal')

  const updateMenu = () => {
    const win = getMainWindow()
    const menu = Menu.buildFromTemplate([
      {
        label: 'Show ttmux',
        click: () => {
          if (win) {
            if (win.isMinimized()) win.restore()
            win.show()
            win.focus()
          }
        }
      },
      {
        label: 'Hide',
        click: () => win?.hide(),
      },
      { type: 'separator' },
      {
        label: 'New Workspace',
        click: () => win?.webContents.send('socket:request', { id: 0, action: 'new_workspace', params: {} }),
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => app.quit(),
      },
    ])
    tray?.setContextMenu(menu)
  }

  updateMenu()

  tray.on('click', () => {
    const win = getMainWindow()
    if (win) {
      if (win.isVisible()) win.hide()
      else { win.show(); win.focus() }
    }
  })
}

export function destroyTray() {
  tray?.destroy()
  tray = null
}
