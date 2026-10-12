// 正式三进程代码 + 实际 SSH/Claude；仅隔离配置目录与命名管道，不替换业务实现。
const { app, BrowserWindow, ipcMain } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const assert = require('node:assert/strict')
const Module = require('node:module')
const electron = require('electron')
const temporary = process.env.TTMUX_TEST_USER_DATA
if (!temporary) throw new Error('请通过 tests/run-electron.cjs 运行')
app.setPath('userData', temporary)
os.homedir = () => temporary
app.disableHardwareAcceleration()
const listen = net.Server.prototype.listen
net.Server.prototype.listen = function (...args) {
  if (typeof args[0] === 'string' && args[0].startsWith('\\\\.\\pipe\\ttmux')) args[0] += '-integration-test'
  return listen.apply(this, args)
}
// 测试窗口从创建起就不可见，避免创建时闪出白窗；后台仍持续渲染和运行定时器。
const testWindows = []
class TestWindow extends BrowserWindow {
  constructor(options) {
    super({ ...options, show: false, webPreferences: { ...options.webPreferences, backgroundThrottling: false } })
    testWindows.push(this)
  }
  static getAllWindows() { return testWindows.filter(win => !win.isDestroyed()) }
  show() {}
  showInactive() {}
}
class TestTray { setToolTip() {} setContextMenu() {} on() {} destroy() {} }
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { ...electron, BrowserWindow: TestWindow, Tray: TestTray }
  return originalLoad.call(this, request, parent, isMain)
}
let verified = false
let diagnose = async () => ({})
app.on('will-quit', () => { if (!verified) { console.error('验收尚未完成，测试进程提前退出'); app.exit(1) } })
const sid = process.env.TTMUX_TEST_SESSION || randomUUID()
const phase = process.env.TTMUX_TEST_PHASE || 'start'
const legacy = process.env.TTMUX_TEST_LEGACY === '1'
if (legacy && phase === 'start') {
  // 模拟旧版只保存侧栏布局的工作区；必须经显式启动请求补齐入口，不猜测 SSH 目标。
  fs.mkdirSync(path.join(temporary, 'sessions'), { recursive: true })
  fs.writeFileSync(path.join(temporary, 'sessions/session.json'), JSON.stringify({
    version: 1, activeWorkspaceIndex: 0,
    workspaces: [{ uuid: sid, name: '远端用量验收', cwd: temporary,
      splitLayout: { type: 'leaf', paneId: 77 } }],
  }))
}
const remoteSession = 'ttmux-verify-' + sid
const q = value => "'" + value.replaceAll("'", "'\\''") + "'"
const psq = value => "'" + value.replaceAll("'", "''") + "'"
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, timeout = 20000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await check()
    if (value) return value
    await delay(200)
  }
  throw new Error('等待验证条件超时')
}
require('../dist/main/index.cjs')

app.whenReady().then(async () => {
  let main
  await delay(2000)
  console.log('测试窗口', TestWindow.getAllWindows().map(win => ({ id: win.id, url: win.webContents.getURL() })))
  await until(async () => {
    main = TestWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/index.html'))
    return main && await main.webContents.executeJavaScript('Boolean(window.ttmux && document.getElementById("root")?.childElementCount)')
  })
  const errors = []
  main.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message) })
  const requests = async (action, params) => {
    const id = Math.floor(Math.random() * 1e9)
    return new Promise((resolve, reject) => {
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
  }
  const claude = ['claude', '--session-id', sid, '--model', 'haiku', '--effort', 'low',
    '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--system-prompt', '只回复用户要求的文字，不使用工具。', '只回复 RELAY_OK'].map(q).join(' ')
  const remote = `if tmux has-session -t ${q(remoteSession)} 2>/dev/null; then exec tmux attach-session -t ${q(remoteSession)}; else exec tmux new-session -s ${q(remoteSession)} ${q(claude)}; fi`
  const command = 'ssh -t ttmux-test.invalid ' + psq(remote)
  // 第二次启动不调用 run_workspace：只观察应用是否自动接回同一个远端任务。
  const response = phase === 'start'
    ? await requests('run_workspace', { name: '远端用量验收', reuse: true, cwd: temporary, cmd: command })
    : await requests('capture', {})
  console.log('启动结果', JSON.stringify(response))
  if (legacy && phase === 'start') assert.equal(response.created, false, '应复用旧工作区而非创建替代工作区')
  const paneId = Number(String(response.paneId).replace(/^p-/, ''))
  const states = () => main.webContents.executeJavaScript(`window.ttmux.claude.state(${paneId})`)
  diagnose = async () => ({ state: await states(), terminal: await requests('capture', { paneId: response.paneId }) })
  await delay(4000)
  console.log('启动后终端输出', await main.webContents.executeJavaScript('document.body.innerText'))
  if (phase === 'start') {
    await until(async () => { const s = await states(); return s?.sessionId === sid && !s.isWorking && s }, 45000)
    await delay(3000)
  } else {
    await until(async () => {
      const text = await main.webContents.executeJavaScript('document.body.innerText')
      if (!text.includes('RELAY_OK')) return false
      const clients = execFileSync('ssh', ['-o', 'BatchMode=yes', 'ttmux-test.invalid',
        'tmux list-clients -t ' + q(remoteSession) + ' -F ' + q('#{client_pid}')], { encoding: 'utf8', windowsHide: true, timeout: 10000 })
      return clients.trim().length > 0
    }, 45000)
  }
  await requests('send_keys', { paneId: response.paneId, keys: 'Only reply RELAY_OK\r' })
  const state = await until(async () => { const s = await states(); return s?.sessionId === sid && s.hookUsedPercentage > 0 && s }, 45000)
  const ball = TestWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/floatingBall.html'))
  const ballTitles = await until(async () => {
    const titles = await ball.webContents.executeJavaScript('Array.from(document.querySelectorAll("[title]")).map(el=>el.title)')
    return titles.some(title => title.includes(`${Math.round(state.hookUsedPercentage)}% context`) && title.includes(state.host)) && titles
  })
  const body = await main.webContents.executeJavaScript('document.body.innerText')
  assert.ok(body.includes('@' + state.host), '主窗口未展示远端主机')
  assert.ok(body.includes(sid.slice(0, 8)), '主窗口未展示本次会话')
  assert.equal(state.source, 'remote')
  assert.equal(errors.length, 0, errors.join('\n'))
  console.log('真实远端状态与悬浮球 DOM', JSON.stringify({ state, ballTitles }))
  await until(async () => { const s = await states(); return s?.sessionId === sid && !s.isWorking }, 45000)
  const reused = await requests('run_workspace', { name: '远端用量验收', reuse: true, cwd: temporary, cmd: command })
  assert.equal(reused.attached, true, '已连接的工作区应复用，不能重复注入 SSH 命令')
  app.on('will-quit', () => {
    const saved = JSON.parse(fs.readFileSync(path.join(temporary, 'sessions/session.json'), 'utf8'))
    assert.ok(saved.workspaces.some(ws => ws.name === '远端用量验收'), '退出时未保存工作区')
    const restored = saved.workspaces.find(ws => ws.name === '远端用量验收')
    if (legacy) {
      assert.equal(restored.uuid, sid, '迁移必须保持旧工作区身份')
      assert.equal(saved.workspaces.filter(ws => ws.name === '远端用量验收').length, 1, '迁移不得重复创建工作区')
    }
    assert.equal(restored.panes[0].restoreCommand, command)
    const buffer = fs.readFileSync(path.join(temporary, 'buffers', restored.panes[0].bufferKey + '.txt'), 'utf8')
    assert.ok(buffer.includes('RELAY_OK'), '退出时未保存最近终端输出')
    fs.writeFileSync(path.join(temporary, `verified-${phase}.json`), JSON.stringify({ sid, state, ballTitles }))
    console.log(phase + '：正常退出已保存会话和输出')
  })
  verified = true
  app.quit()
}).catch(async error => {
  console.error(error)
  try { console.error('失败现场', JSON.stringify(await diagnose())) } catch (captureError) { console.error('现场读取失败', captureError) }
  try { execFileSync('ssh', ['-o', 'BatchMode=yes', 'ttmux-test.invalid', 'tmux kill-session -t ' + q(remoteSession)], { windowsHide: true, timeout: 15000 }) } catch {}
  app.exit(1)
})
