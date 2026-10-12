// 无图形窗口的 PTY 生命周期验证：创建、回显、缩放、关闭及进程退出。
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const fork = cp.fork
let cleanupHelpers = 0
cp.fork = function (file, ...args) {
  if (String(file).includes('conpty_console_list_agent')) cleanupHelpers++
  return fork.call(this, file, ...args)
}
const pty = require('node-pty')
const useConptyDll = process.argv.includes('--dll')
async function cycle(index) {
  const term = pty.spawn('powershell.exe', ['-NoLogo', '-NoProfile'], {
    cols: 100, rows: 30, name: 'xterm-256color', useConptyDll,
    env: { ...process.env, TERM: 'xterm-256color' },
  })
  let output = ''
  let sent = false
  const exit = new Promise(resolve => term.onExit(resolve))
  const started = Date.now()
  let readyMs = 0
  let killMs = 0
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('PTY 启动/回显超时')), 10000)
      term.onData(data => {
        // 模拟 xterm 对光标位置查询的回答，否则 ConPTY 会等待超时，歪曲启动耗时。
        if (data.includes('\x1b[6n')) term.write('\x1b[1;1R')
        output = (output + data).slice(-8000)
        if (!sent && output.includes('>')) { sent = true; term.write("Write-Output ('PTY_' + 'READY')\r") }
        if (output.includes('PTY_READY')) { clearTimeout(timeout); resolve() }
      })
    })
    readyMs = Date.now() - started
    term.resize(120, 40)
  } finally {
    const killing = Date.now()
    term.kill()
    killMs = Date.now() - killing
  }
  let timeout
  try {
    await Promise.race([exit, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('PTY 关闭超时')), 10000) })])
  } finally { clearTimeout(timeout) }
  assert.throws(() => process.kill(term.pid, 0), 'PTY 主进程应已经退出')
  console.log(JSON.stringify({ index, useConptyDll, durationMs: Date.now() - started, readyMs, killMs, cleanupHelpers }))
}
(async () => {
  for (let index = 0; index < 3; index++) await cycle(index)
  if (useConptyDll) assert.equal(cleanupHelpers, 0, '新路径不能再派生发生 AttachConsole 竞态的助手')
})().catch(error => { console.error(error); process.exitCode = 1 })
