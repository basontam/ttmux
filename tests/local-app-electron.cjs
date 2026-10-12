// 真实本地 CLI 的两阶段恢复验收；隔离 ttmux 数据，只读取实际 CLI 的进程登记目录。
const electron = require('electron')
const { app, BrowserWindow, ipcMain } = electron
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const Module = require('node:module')
const assert = require('node:assert/strict')
const temporary = process.env.TTMUX_TEST_USER_DATA
const variant = process.env.TTMUX_TEST_AGENT || 'claude-internal'
const sid = process.env.TTMUX_TEST_SESSION
const phase = process.env.TTMUX_TEST_PHASE
if (!temporary || !sid || !['claude', 'claude-internal'].includes(variant)) throw new Error('请使用测试运行器')
const realHome = os.homedir()
const sessions = path.join(realHome, '.' + variant, 'sessions')
const localDir = path.join(temporary, '.' + variant)
fs.mkdirSync(localDir, { recursive: true })
if (!fs.existsSync(path.join(localDir, 'sessions'))) fs.symlinkSync(sessions, path.join(localDir, 'sessions'), 'junction')
if (!fs.existsSync(path.join(localDir, 'projects'))) fs.symlinkSync(path.join(realHome, '.' + variant, 'projects'), path.join(localDir, 'projects'), 'junction')
app.setPath('userData', temporary)
os.homedir = () => temporary
app.disableHardwareAcceleration()
const listen = net.Server.prototype.listen
net.Server.prototype.listen = function (...args) {
  if (typeof args[0] === 'string' && args[0].startsWith('\\\\.\\pipe\\ttmux')) args[0] += '-local-test'
  return listen.apply(this, args)
}
const windows = []
class TestWindow extends BrowserWindow {
  constructor(options) {
    super({ ...options, show: false, webPreferences: { ...options.webPreferences, backgroundThrottling: false } })
    windows.push(this)
  }
  static getAllWindows() { return windows.filter(win => !win.isDestroyed()) }
  show() {}
  showInactive() {}
}
class TestTray { setToolTip() {} setContextMenu() {} on() {} destroy() {} }
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  return request === 'electron' ? { ...electron, BrowserWindow: TestWindow, Tray: TestTray }
    : originalLoad.call(this, request, parent, isMain)
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, timeout = 45000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { const result = await check(); if (result) return result; await delay(500) }
  throw new Error('等待本地任务超时')
}
let main
let verified = false
app.on('will-quit', () => { if (!verified) app.exit(1) })
require('../dist/main/index.cjs')
app.whenReady().then(async () => {
  await until(async () => {
    main = TestWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/index.html'))
    return main && await main.webContents.executeJavaScript('Boolean(window.ttmux && document.querySelector(".xterm"))')
  })
  const request = (action, params) => new Promise((resolve, reject) => {
    const id = Math.random()
    const timer = setTimeout(() => { ipcMain.removeListener('socket:response', handler); reject(new Error(action + ' 超时')) }, 15000)
    const handler = (event, responseId, result) => {
      if (event.sender !== main.webContents || responseId !== id) return
      clearTimeout(timer)
      ipcMain.removeListener('socket:response', handler)
      resolve(result)
    }
    ipcMain.on('socket:response', handler)
    main.webContents.send('socket:request', { id, action, params })
  })
  await delay(2500)
  if (phase === 'start') {
    await request('run_workspace', { name: '本地恢复验收', cwd: temporary, reuse: true })
    await delay(2000)
    // 从普通键盘输入启动，不给 run_workspace 或 Vault 传递恢复入口。
    const cmd = `${variant} --strict-mcp-config --tools= --model haiku --session-id ${sid}\r`
    await request('send_keys', { keys: cmd })
  }
  const sessionFile = path.join(temporary, 'sessions/session.json')
  const savedTask = () => {
    try { return JSON.parse(fs.readFileSync(sessionFile, 'utf8')).workspaces.flatMap(ws => ws.panes || []).find(p => p.restoreCommand === `${variant} --resume ${sid}`) } catch { return null }
  }
  const currentRecord = () => {
    const files = fs.readdirSync(sessions).filter(name => /^\d+\.json$/.test(name))
    for (const name of files) {
      try {
        const record = JSON.parse(fs.readFileSync(path.join(sessions, name), 'utf8'))
        if (record.cwd === temporary && (phase === 'restart' || record.sessionId === sid)) {
          process.kill(record.pid, 0)
          return record
        }
      } catch {}
    }
    return null
  }
  let trusted = false
  const current = await until(async () => {
    const content = await main.webContents.executeJavaScript('document.body.innerText')
    // 仅确认本次隔离目录的常规工作区信任提示，不改 Agent 权限策略。
    if (!trusted && content.includes('Yes, I trust this folder')) {
      trusted = true
      await request('send_keys', { keys: '\r' })
    }
    return currentRecord()
  })
  if (phase === 'start') {
    await request('send_keys', { keys: 'Only reply LOCAL_RESTORE_OK\r' })
    const projects = path.join(realHome, '.' + variant, 'projects')
    await until(async () => {
      for (const directory of fs.readdirSync(projects, { withFileTypes: true })) {
        if (!directory.isDirectory()) continue
        const file = path.join(projects, directory.name, sid + '.jsonl')
        if (!fs.existsSync(file)) continue
        const messages = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
        if (messages.some(message => message.type === 'assistant' && JSON.stringify(message.message).includes('LOCAL_RESTORE_OK'))) return true
      }
      return false
    }, 60000)
  }
  if (phase === 'restart') {
    const first = JSON.parse(fs.readFileSync(path.join(temporary, 'verified-start.json'), 'utf8'))
    assert.ok(current.startedAt > first.startedAt, '必须是重启后的新 Agent 进程')
    await until(async () => (await main.webContents.executeJavaScript('document.body.innerText')).includes('LOCAL_RESTORE_OK'))
  }
  await until(async () => savedTask())
  // 覆盖登记文件 ID 发生变化后的至少一轮刷新，不能只检查刚加载的旧快照。
  await delay(3500)
  assert.ok(savedTask(), '真实恢复身份不应被没有对话的启动登记 ID 覆盖')
  console.log('本地任务实际登记', JSON.stringify({ phase, variant, pid: current.pid, sessionId: current.sessionId, cwd: current.cwd }))
  app.on('will-quit', () => {
    assert.ok(savedTask(), '退出未保存精确恢复命令')
    fs.writeFileSync(path.join(temporary, `verified-${phase}.json`), JSON.stringify(current))
  })
  verified = true
  app.quit()
}).catch(async error => {
  console.error(error)
  if (main && !main.isDestroyed()) console.error('本地测试终端', await main.webContents.executeJavaScript('document.body.innerText'))
  app.exit(1)
})
