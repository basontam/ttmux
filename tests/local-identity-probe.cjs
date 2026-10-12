// 使用 Electron 的 Node 模式运行原生 PTY，不创建任何图形窗口。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const pty = require('node-pty')
const assert = require('node:assert/strict')
const Module = require('node:module')
const compiled = new Module(__filename + '.logic', module)
compiled.paths = module.paths
compiled._compile(require('esbuild').buildSync({ entryPoints: [path.join(__dirname, '../src/main/localTask.ts')],
  bundle: true, write: false, platform: 'node', format: 'cjs' }).outputFiles[0].text, __filename)
const sid = process.argv[2]
if (!/^[0-9a-f-]{36}$/i.test(sid || '')) throw new Error('需要指定本次诊断自己的测试会话 ID')
const requestedCwd = process.argv[3]
if (requestedCwd && (path.dirname(path.resolve(requestedCwd)) !== path.resolve(os.tmpdir()) || !path.basename(requestedCwd).startsWith('ttmux-electron-test-'))) {
  throw new Error('恢复探针只允许使用已隔离的临时测试目录')
}
const temporary = requestedCwd || fs.mkdtempSync(path.join(os.tmpdir(), 'ttmux-identity-'))
const created = !requestedCwd || !fs.existsSync(temporary)
if (!fs.existsSync(temporary)) fs.mkdirSync(temporary)
const shell = pty.spawn('powershell.exe', ['-NoLogo', '-NoProfile'], {
  name: 'xterm-256color', cols: 160, rows: 45, cwd: temporary,
  env: { ...process.env, TERM: 'xterm-256color' },
})
let output = ''
let trusted = false
let launched = false
shell.onData(data => {
  output = (output + data).slice(-32000)
  const text = output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
  if (!launched && text.includes('>')) {
    launched = true
    shell.write(`claude-internal --strict-mcp-config --resume ${sid}\r`)
  }
  if (!trusted && text.includes('Yes, I trust this folder')) { trusted = true; shell.write('\r') }
})
setTimeout(() => {
  try {
    const all = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,CreationDate | ConvertTo-Json -Compress'],
    { encoding: 'utf8', windowsHide: true, timeout: 10000 }))
    const owned = new Set([shell.pid])
    for (let size = -1; size !== owned.size;) {
      size = owned.size
      for (const record of all) if (owned.has(record.ParentProcessId)) owned.add(record.ProcessId)
    }
    console.log('本次进程树', JSON.stringify(all.filter(record => owned.has(record.ProcessId))))
    for (const variant of ['claude', 'claude-internal']) {
      const dir = path.join(os.homedir(), '.' + variant, 'sessions')
      if (!fs.existsSync(dir)) continue
      for (const name of fs.readdirSync(dir)) {
        if (!/^\d+\.json$/.test(name) || !owned.has(Number(name.slice(0, -5)))) continue
        console.log('本次登记', variant, fs.readFileSync(path.join(dir, name), 'utf8'))
      }
    }
    console.log('本次终端输出', output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').slice(-3500))
    const task = compiled.exports.findOwnedLocalTask(shell.pid, all, os.homedir())
    assert.equal(task?.sessionId, sid, '必须识别恢复的真实对话，不能采用无对话的登记 ID')
    console.log('源码实际识别结果', JSON.stringify(task))
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  } finally {
    // 仅结束该探针创建的 PTY，不触碰正式 ttmux 或已有用户任务。
    shell.kill()
    setTimeout(() => {
      // 只删除探针自己创建的空目录；CLI 产生其他文件时保留供检查。
      if (created) { try { fs.rmdirSync(temporary) } catch {} }
      process.exit(process.exitCode || 0)
    }, 6000)
  }
}, 15000)
