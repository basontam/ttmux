// 系统托盘 — 后台运行 + 快速操作
import { Tray, Menu, BrowserWindow, app, nativeImage } from 'electron'
import { join } from 'path'
import { loadConfig, saveConfig } from './config'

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

  /**
   * 把主窗恢复到前台。托盘单击 / 双击 / 菜单项共用同一实现。
   *
   * Windows 上双击会先派发一次 click 再派发 double-click，两个 handler 各写
   * 一套逻辑且行为不一致时，就会出现「单击有反应、双击反而没反应」这类怪象。
   *
   * 另外 isVisible() 为 true 只代表窗口没被 hide，它仍可能被别的窗口完全遮挡，
   * 所以无论当前可见与否都要重新 show + focus。
   */
  const revealMainWindow = () => {
    const win = getMainWindow()
    if (!win || win.isDestroyed()) return
    try {
      if (win.isMinimized()) win.restore()
      // 短暂置顶再取消，绕开 Windows 限制后台进程抢焦点的行为
      // （否则往往只是任务栏图标闪烁，窗口不会真的到前台）
      win.setAlwaysOnTop(true)
      win.show()
      win.focus()
      win.setAlwaysOnTop(false)
      win.moveTop()
    } catch (e) {
      console.warn('[Tray] failed to reveal main window:', e)
    }
  }

  const updateMenu = () => {
    // 注意：不在此处捕获 win —— updateMenu 可能在主窗尚未就绪时执行，
    // 那样闭包里会永久持有 null，菜单项点了没反应。
    // 所有菜单项都在 click 时实时取窗口。
    const menu = Menu.buildFromTemplate([
      {
        label: 'Show ttmux',
        click: () => revealMainWindow(),
      },
      {
        label: 'Hide',
        click: () => getMainWindow()?.hide(),
      },
      { type: 'separator' },
      {
        label: 'New Workspace',
        click: () => getMainWindow()?.webContents.send('socket:request', { id: 0, action: 'new_workspace', params: {} }),
      },
      { type: 'separator' },
      // B4：悬浮球控制入口必须放在托盘 —— 开启穿透后球本身点不到（右键菜单也失效），
      // 若只在球上提供开关就会把用户锁死在穿透模式里。
      {
        label: '悬浮球',
        submenu: [
          {
            label: '显示悬浮球',
            click: () => {
              // 走统一入口以清除"用户隐藏"意图，否则提示事件仍不会自动弹回
              try { require('./floatingBall').showFloatingBall() } catch {}
            },
          },
          {
            label: '隐藏悬浮球',
            click: () => {
              // 走统一入口以记录"用户隐藏"意图，否则下一条消息又把球弹回来
              try { require('./floatingBall').hideFloatingBall() } catch {}
            },
          },
          { type: 'separator' },
          {
            label: '鼠标穿透',
            type: 'checkbox',
            checked: !!loadConfig().ballClickThrough,
            click: (item) => {
              try {
                const cfg = loadConfig()
                cfg.ballClickThrough = item.checked
                saveConfig(cfg)
                require('./floatingBall').applyBallSettingsFromConfig?.()
              } catch {}
            },
          },
          {
            label: '免打扰',
            type: 'checkbox',
            checked: !!loadConfig().ballDoNotDisturb,
            click: (item) => {
              try {
                const cfg = loadConfig()
                cfg.ballDoNotDisturb = item.checked
                saveConfig(cfg)
                require('./floatingBall').applyBallSettingsFromConfig?.()
              } catch {}
            },
          },
        ],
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

  // B4：菜单里的 checkbox（穿透/免打扰）读的是构建那一刻的 config，
  // 若不刷新，用户在设置面板改过之后托盘会显示过期状态。
  tray.on('right-click', () => {
    updateMenu()
    tray?.popUpContextMenu()
  })

  tray.on('click', revealMainWindow)
  tray.on('double-click', revealMainWindow)
}

export function destroyTray() {
  tray?.destroy()
  tray = null
}
