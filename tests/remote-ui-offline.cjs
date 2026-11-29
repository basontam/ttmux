// Optional renderer smoke, after npm run build. Every browser request is intercepted.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
async function run() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--disable-background-networking'],
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.setDefaultTimeout(9000)
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== 'https://ttmux.test') return route.abort()
      const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
      const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html' }
      await route.fulfill({
        contentType: mime[path.extname(name)] || 'application/octet-stream',
        body: await fs.readFile(path.join(__dirname, '../dist/renderer', name)),
      })
    })
    await page.addInitScript(() => {
      let seq = 0,
        listener = () => {},
        phase = 'waiting'
      const noop = () => {},
        asyncNoop = async () => undefined
      const data = {
        version: 2,
        activeWorkspaceIndex: 0,
        workspaces: ['Alpha', 'Bravo'].map((name) => ({
          uuid: name,
          name,
          cwd: '',
          activePaneIndex: name === 'Alpha' ? 1 : 0,
          splitLayout: name === 'Alpha'
            ? { type:'split', direction:'vertical', first:{type:'leaf'}, second:{type:'leaf'} }
            : { type:'leaf' },
          panes: [
            {
              type: 'terminal',
              cwd: '',
              title: name,
              remote: name === 'Alpha' ? { host: 'fixture', session: name } : undefined,
            },
            ...(name === 'Alpha' ? [{ type:'terminal', cwd:'', title:'Local shell' }] : []),
          ],
        })),
      }
      window.closedClients = []
      window.createdClients = []
      window.ttmux = {
        socket: { onRequest: f => { window.fakeRequest = f; return noop }, respond: noop },
        session: {
          load: async () => JSON.parse(localStorage.getItem('layout')) ?? data,
          save: async layout => localStorage.setItem('layout', JSON.stringify(layout)),
        },
        localTask: asyncNoop,
        config: { load: async () => ({}) },
        pty: {
          create: async ({remote,ticket}) => {
            if (remote && !window.failedOnce) { window.failedOnce = true; throw Error('fixture terminal unavailable') }
            const id = ++seq
            window.createdClients.push(id)
            if (remote) { window.remoteId = id; if (ticket) throw Error('unexpected bootstrap ticket') }
            return {id, pid:0}
          },
          onData: () => noop,
          onExit: () => noop,
          resize: asyncNoop,
          write: () => {
            throw Error('unexpected terminal input')
          },
          kill: async id => { window.closedClients.push(id) },
        },
        claude: {
          setActivePane: asyncNoop,
          bind: asyncNoop,
          unbind: asyncNoop,
          state: asyncNoop,
          onUpdate: () => noop,
        },
        fs: { readFile: async (s) => 'preview ' + s, gitBranch: asyncNoop },
        remote: {
          directory: async (id) => id !== window.remoteId && window.fixtureExited ? null : ({
            connection:'ssh:' + id, key:'view:' + id, host:'fixture', root:id === window.remoteId ? window.fixtureRoot || '/Alpha' : '/Bravo',
          }),
          bindingRoot: async (_id, target) => { window.fixtureRoot = target.root },
          prefer: asyncNoop,
          status: async () => ({ phase }),
          retry: async (id) => {
            if (id !== window.remoteId) throw Error('wrong reconnect target')
            phase = 'connecting'
            listener(id, { phase })
            window.prove = () => { phase = 'connected'; listener(id, {phase}) }
          },
          wake: asyncNoop,
          onStatus: (f) => {
            listener = f
            return noop
          },
          onProgress: () => noop,
          cancel: asyncNoop,
          files: async (id, key, req, op, p) => {
            if (key !== 'view:' + id) throw Error('wrong file target')
            if (op === 'list')
              return { entries: [{ name: 'report.txt', kind: 'file', size: 10 }], more: false }
            if (op === 'preview') return '/fixture/' + id + '/report.txt'
            if (op === 'download') return 'report.txt'
          },
        },
      }
    })
    await page.goto('https://ttmux.test/')
    await page.getByText('fixture terminal unavailable', {exact:true}).waitFor()
    const reconnect = page.getByRole('button', { name:'重新连接', exact:true })
    await reconnect.click()
    await reconnect.click()
    await page.getByText('正在接回', {exact:true}).waitFor()
    assert.equal(await page.getByText('已连接', {exact:true}).count(), 0)
    await page.evaluate(() => window.prove())
    await page.getByText('已连接', { exact: true }).first().waitFor()
    await page.getByRole('button', { name: 'report.txt', exact: true }).click()
    await page.getByText(/preview \/fixture\/\d+\/report.txt/).waitFor()
    await page.getByRole('button', { name: '‹ report.txt' }).click()
    await page.getByRole('button', { name: '下载 report.txt' }).click()
    await page.getByText('已下载：report.txt').waitFor()
    await page.getByTitle('Close panel', {exact:true}).click()
    await page.waitForTimeout(2800)
    assert.equal(await page.getByText('fixture:/Alpha/').count(),0)
    await page.evaluate(() => { window.fixtureRoot = '/session-project' })
    await page.getByText('fixture:/session-project/').waitFor()
    await page.evaluate(() => window.fakeRequest({id:1,action:'run_workspace',params:{
      reuse:true,name:'Alpha',remote:{host:'fixture',session:'Alpha',root:'/existing-project'},
    }}))
    await page.getByText('fixture:/existing-project/').waitFor()
    await page.getByText('Bravo', { exact: true }).first().click()
    await page.getByText('fixture:/Bravo/').waitFor()
    assert.equal(await page.getByText('已下载：report.txt').count(), 0)
    await page.evaluate(() => { window.fixtureExited = true })
    await page.getByText('fixture:/Bravo/').waitFor({state:'detached'})
    const closeCard = name => page.getByText(name, {exact:true}).first()
      .locator('xpath=ancestor::div[.//button[@title="Close"]][1]').getByTitle('Close', {exact:true}).click()
    await closeCard('Bravo')
    await closeCard('Alpha')
    const emptyLayout = () => {
      const layout = JSON.parse(localStorage.getItem('layout'))
      return layout?.activeWorkspaceIndex === -1 && layout.workspaces.length === 0
    }
    await page.waitForFunction(emptyLayout)
    assert.equal(await page.locator('.xterm').count(), 0)
    assert.equal(await page.evaluate(() => window.closedClients.filter(id => id === window.remoteId).length), 1)
    await page.reload()
    const newWorkspace = page.getByRole('button', {name: /New Workspace/})
    await newWorkspace.waitFor()
    assert.deepEqual(await page.evaluate(() => window.createdClients), [])
    assert.equal(await page.locator('.xterm').count(), 0)
    await newWorkspace.click()
    await page.getByPlaceholder('Workspace 1').fill('Fresh')
    await page.getByPlaceholder('Workspace 1').press('Enter')
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('layout')).workspaces[0]?.name === 'Fresh')
    await closeCard('Fresh')
    await page.waitForFunction(emptyLayout)
    await page.evaluate(() => window.fakeRequest({id:2,action:'new_workspace',params:{name:'External'}}))
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('layout')).workspaces[0]?.name === 'External')
    assert.deepEqual(errors, [])
    console.log(
      'Offline renderer: reconnect, remote files, close last workspace, persist empty layout and reopen OK',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
