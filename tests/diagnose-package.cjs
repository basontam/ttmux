// 连接显式开启调试端口的 ttmux；默认只读，不刷新、不清理用户数据。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
async function run() {
  const targets = await (await fetch('http://127.0.0.1:9223/json/list')).json()
  const target = targets.find(item => item.url.endsWith('/index.html') && item.url.includes('/ttmux-win32-x64/'))
  if (!target) throw new Error('未找到固定安装路径的主窗口')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let id = 0
  const pending = new Map()
  const errors = []
  ws.onmessage = event => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown' || message.method === 'Inspector.targetCrashed') errors.push(message)
    if (message.id && pending.has(message.id)) {
      const { resolve, reject, timer } = pending.get(message.id)
      clearTimeout(timer)
      pending.delete(message.id)
      message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result)
    }
  }
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const request = ++id
    const timer = setTimeout(() => { pending.delete(request); reject(new Error(method + ' 超时')) }, 10000)
    pending.set(request, { resolve, reject, timer })
    ws.send(JSON.stringify({ id: request, method, params }))
  })
  try {
    await call('Runtime.enable')
    await call('Page.enable')
    const state = async () => (await call('Runtime.evaluate', {
      expression: 'JSON.stringify({ready:document.readyState,rootChildren:document.getElementById("root")?.childElementCount,body:document.body.innerText.slice(0,1400),api:!!window.ttmux,location:location.href})', returnByValue: true,
    })).result.value
    console.log('首次现场', await state())
    if (process.argv.includes('--reload')) await call('Page.reload', { ignoreCache: false })
    await new Promise(resolve => setTimeout(resolve, 3000))
    console.log('三秒后', await state())
    console.log('渲染异常', JSON.stringify(errors))
    const shot = await call('Page.captureScreenshot', { format: 'png' })
    const output = path.join(os.tmpdir(), 'ttmux-diagnostic-' + Date.now() + '.png')
    fs.writeFileSync(output, Buffer.from(shot.data, 'base64'))
    console.log('当前窗口截图', output)
  } finally { ws.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
