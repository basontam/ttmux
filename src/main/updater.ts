// 自动更新 — electron-updater
import { autoUpdater } from 'electron-updater'
import { BrowserWindow, dialog } from 'electron'

export function setupAutoUpdater(getMainWindow: () => BrowserWindow | null) {
  // 检查更新（启动后 3 秒）
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch((e) => {
      console.warn('[Updater] Check failed:', e.message)
    })
  }, 3000)

  autoUpdater.on('update-available', (info) => {
    console.log('[Updater] Update available:', info.version)
    const win = getMainWindow()
    if (win) {
      win.webContents.send('updater:available', info)
    }
  })

  autoUpdater.on('update-downloaded', (info) => {
    console.log('[Updater] Update downloaded:', info.version)
    const win = getMainWindow()
    if (!win) return

    dialog.showMessageBox(win, {
      type: 'info',
      title: 'Update Ready',
      message: `ttmux ${info.version} is ready to install.`,
      detail: 'Restart now to apply the update.',
      buttons: ['Restart Now', 'Later'],
      defaultId: 0,
    }).then((result) => {
      if (result.response === 0) {
        autoUpdater.quitAndInstall()
      }
    })
  })

  autoUpdater.on('error', (err) => {
    console.warn('[Updater] Error:', err.message)
  })
}
