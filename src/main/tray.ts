// 系统托盘 — 后台运行 + 快速操作
import { Tray, Menu, BrowserWindow, app, nativeImage } from 'electron'
import { join } from 'path'

let tray: Tray | null = null

export function createTray(getMainWindow: () => BrowserWindow | null) {
  // 托盘图标：打包后从 extraResources，开发模式从项目 resources/
  const trayIconPath = app.isPackaged
    ? join(process.resourcesPath, 'tray-16.png')
    : join(__dirname, '../../resources/tray-16.png')
  let icon: Electron.NativeImage
  try {
    icon = nativeImage.createFromPath(trayIconPath)
    if (icon.isEmpty()) throw new Error('empty')
  } catch {
    // fallback: 从 exe 提取
    icon = nativeImage.createFromPath(app.getPath('exe')).resize({ width: 16, height: 16 })
  }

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
        click: () => {
          app.exit(0)
        },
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
