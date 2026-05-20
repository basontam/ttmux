// 应用菜单：File / Edit / View / Window / Help
import { app, Menu, MenuItemConstructorOptions, BrowserWindow, dialog, shell } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'

const RECENT_FILE = path.join(os.homedir(), '.ttmux', 'recent.json')
const MAX_RECENT = 10

interface RecentEntry {
  path: string
  name: string
  ts: number
}

function ensureDir() {
  try {
    fs.mkdirSync(path.dirname(RECENT_FILE), { recursive: true })
  } catch {}
}

export function loadRecent(): RecentEntry[] {
  try {
    if (fs.existsSync(RECENT_FILE)) {
      const data = JSON.parse(fs.readFileSync(RECENT_FILE, 'utf-8'))
      if (Array.isArray(data)) return data
    }
  } catch {}
  return []
}

export function saveRecent(list: RecentEntry[]) {
  ensureDir()
  try {
    fs.writeFileSync(RECENT_FILE, JSON.stringify(list, null, 2), 'utf-8')
  } catch {}
}

export function addRecent(folderPath: string) {
  if (!folderPath) return
  const list = loadRecent()
  const filtered = list.filter(e => e.path !== folderPath)
  const entry: RecentEntry = {
    path: folderPath,
    name: path.basename(folderPath) || folderPath,
    ts: Date.now(),
  }
  const next = [entry, ...filtered].slice(0, MAX_RECENT)
  saveRecent(next)
  return next
}

export function clearRecent() {
  saveRecent([])
}

function sendToRenderer(channel: string, ...args: any[]) {
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
  win?.webContents.send(channel, ...args)
}

async function openFolderDialog(): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
  if (!win) return null
  const result = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
    title: 'Open Folder',
  })
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0]
}

export function buildAppMenu() {
  const recent = loadRecent()

  const recentSubmenu: MenuItemConstructorOptions[] = recent.length
    ? [
        ...recent.map(r => ({
          label: `${r.name}    ${r.path}`,
          click: () => {
            addRecent(r.path)
            sendToRenderer('menu:open-recent', r.path)
            buildAppMenu() // 重建菜单刷新顺序
          },
        })),
        { type: 'separator' as const },
        {
          label: 'Clear Recent',
          click: () => {
            clearRecent()
            buildAppMenu()
          },
        },
      ]
    : [{ label: 'No Recent Folders', enabled: false }]

  const template: MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'New Workspace',
          accelerator: 'CmdOrCtrl+Shift+T',
          click: () => sendToRenderer('menu:new-workspace'),
        },
        { type: 'separator' },
        {
          label: 'Open Folder...',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const folder = await openFolderDialog()
            if (folder) {
              addRecent(folder)
              sendToRenderer('menu:open-folder', folder)
              buildAppMenu()
            }
          },
        },
        {
          label: 'Open Recent',
          submenu: recentSubmenu,
          toolTip: 'Open recent folder and resume Claude session (claude-internal -c)',
        },
        { type: 'separator' },
        {
          label: 'Split Horizontal',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => sendToRenderer('menu:split-horizontal'),
        },
        {
          label: 'Split Vertical',
          accelerator: 'CmdOrCtrl+Shift+E',
          click: () => sendToRenderer('menu:split-vertical'),
        },
        { type: 'separator' },
        {
          label: 'Settings',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendToRenderer('menu:settings'),
        },
        { type: 'separator' },
        {
          label: 'Exit',
          accelerator: process.platform === 'darwin' ? 'Cmd+Q' : 'Alt+F4',
          role: 'quit',
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        {
          label: 'Find',
          accelerator: 'CmdOrCtrl+F',
          click: () => sendToRenderer('menu:find'),
        },
        {
          label: 'Command Palette',
          accelerator: 'CmdOrCtrl+Shift+P',
          click: () => sendToRenderer('menu:command-palette'),
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Toggle Sidebar',
          accelerator: 'CmdOrCtrl+Shift+B',
          click: () => sendToRenderer('menu:toggle-sidebar'),
        },
        {
          label: 'Toggle File Tree',
          accelerator: 'CmdOrCtrl+Shift+F',
          click: () => sendToRenderer('menu:toggle-files'),
        },
        {
          label: 'Toggle Diff View',
          accelerator: 'CmdOrCtrl+Shift+G',
          click: () => sendToRenderer('menu:toggle-diff'),
        },
        {
          label: 'Toggle Vault (Sessions)',
          accelerator: 'CmdOrCtrl+Shift+V',
          click: () => sendToRenderer('menu:toggle-vault'),
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'close' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'ttmux Documentation',
          click: () => shell.openExternal('https://github.com/'),
        },
        {
          label: 'Report an Issue',
          click: () => shell.openExternal('https://github.com/'),
        },
        { type: 'separator' },
        {
          label: `About ttmux v${app.getVersion()}`,
          click: () => {
            const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
            if (win) {
              dialog.showMessageBox(win, {
                type: 'info',
                title: 'About ttmux',
                message: 'ttmux',
                detail: `Version: ${app.getVersion()}\nElectron: ${process.versions.electron}\nNode: ${process.versions.node}\nChromium: ${process.versions.chrome}`,
                buttons: ['OK'],
              })
            }
          },
        },
      ],
    },
  ]

  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)
}
