import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, writeFile, readFile, readdir, symlink, mkdir, rm, realpath } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, Function>(),
  save: vi.fn(),
  quit: [] as Function[],
}))
vi.mock('electron', () => ({
  app: { on: (_name: string, f: Function) => electron.quit.push(f) },
  BrowserWindow: { fromWebContents: () => ({}) },
  dialog: { showSaveDialog: electron.save },
  ipcMain: { handle: (n: string, f: Function) => electron.handlers.set(n, f) },
}))
import { discoverDirectory, setupRemoteFiles } from '../src/main/remoteFiles'

// PATH contains a private SSH stub which executes ONLY the bundled read helper on this machine.
describe.skipIf(process.platform === 'win32')('remote file transfer through isolated stdio', () => {
  it('lists the configured root, preserves binary bytes and rejects symlinks and partial downloads', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'ttmux-files-test-')))
    const root = join(dir, 'project'),
      bin = join(dir, 'bin'),
      saved = join(dir, 'saved.bin')
    await mkdir(bin)
    await mkdir(root)
    await writeFile(
      join(bin, 'ssh'),
      '#!/bin/sh\nfor arg do last=$arg; done\ncase "$last" in "python3 -I -B -c "*) exec /bin/sh -c "$last";; *) exit 1;; esac\n',
      { mode: 0o700 },
    )
    vi.stubEnv('PATH', bin + ':' + process.env.PATH)
    const checked = vi.fn(),
      event = { sender: { send: vi.fn(), isDestroyed: () => false } }
    const client = {
      target: { key: 'fixture', root, host: 'fixture', session: 'sample' },
      status: { phase: 'connected' },
      lifetime: new AbortController(),
    }
    setupRemoteFiles(async (id, key) => {
      if (client.status.phase !== 'connected' || id !== 1 || key !== 'fixture') throw Error('尚未接回')
      return client
    }, checked)
    const call = (op: string, path: string) =>
      electron.handlers.get('remote:files')!(event, 1, 'sample', op, path, 0, 'fixture')
    try {
      const signal = new AbortController().signal
      const ssh = {key:'manual', host:'fixture', manual:true}
      expect(await discoverDirectory(client.target, undefined, signal)).toMatchObject({root})
      expect(await discoverDirectory(ssh, root, signal)).toMatchObject({root, loginFallback:false})
      expect(await discoverDirectory(ssh, undefined, signal)).toMatchObject({loginFallback:true})
      await writeFile(join(bin,'tmux'), '#!/bin/sh\nprintf "%s %s\\n" \'15:$3:1234\' "$TTMUX_TEST_DIR"\n', {mode:0o700})
      vi.stubEnv('TTMUX_TEST_DIR',root)
      const managed = { key:'bound', host:'fixture', session:'demo', identity:'15:$3:1234' }
      expect(await discoverDirectory(managed, undefined, signal)).toMatchObject({root})
      const work = join(dir, '会话 目录')
      await mkdir(work)
      expect(await discoverDirectory({...managed,root}, work, signal)).toMatchObject({root:work})
      expect(await discoverDirectory({...managed,root}, join(dir, 'container-only'), signal)).toMatchObject({root})
      expect(await discoverDirectory({...managed,root:join(dir,'moved')}, undefined, signal)).toMatchObject({root})
      const alias = join(dir, 'linked-project')
      await symlink(work, alias)
      expect(await discoverDirectory(ssh, alias, signal)).toMatchObject({root:work})
      await expect(discoverDirectory({...managed,identity:'16:$3:1234'}, undefined, signal)).rejects.toThrow()
      const payload = Buffer.from([0, 254, 13, 10, 65])
      await writeFile(join(root, "July's 预算.bin"), payload)
      await symlink(dir, join(root, 'outside'))
      const page = await call('list', '')
      expect(page.entries).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'outside', kind: 'unsupported' })]),
      )
      await expect(call('list', 'outside')).rejects.toThrow()
      await expect(call('list', '..')).rejects.toThrow()
      electron.save.mockResolvedValue({ filePath: saved, canceled: false })
      await call('download', "July's 预算.bin")
      expect(await readFile(saved)).toEqual(payload)
      // Mutate the source AFTER stat and before the transfer.
      electron.save.mockImplementationOnce(async () => {
        await writeFile(join(root, "July's 预算.bin"), 'changed')
        return { filePath: saved, canceled: false }
      })
      await expect(call('download', "July's 预算.bin")).rejects.toThrow()
      expect(await readFile(saved)).toEqual(payload)
      await writeFile(join(root, 'large.bin'), Buffer.alloc(8 * 1024 * 1024))
      let interrupted = false
      event.sender.send.mockImplementation((_channel, req, received, total) => {
        if (received > 0 && received < total && !interrupted) {
          interrupted = true
          electron.handlers.get('remote:cancel')!(event, req)
        }
      })
      await expect(call('download', 'large.bin')).rejects.toThrow()
      expect(interrupted).toBe(true)
      expect(await readFile(saved)).toEqual(payload)
      electron.save.mockImplementationOnce(async () => {
        electron.handlers.get('remote:cancel')!(event, 'sample')
        return { filePath: saved, canceled: false }
      })
      await expect(call('download', "July's 预算.bin")).rejects.toThrow()
      expect(await readFile(saved)).toEqual(payload)
      expect((await readdir(dir)).some((p) => p.endsWith('.part'))).toBe(false)
      client.status.phase = 'waiting'
      await expect(call('list', '')).rejects.toThrow('尚未接回')
      expect(checked).toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
      await rm(dir, { recursive: true, force: true })
    }
  }, 20000)
})
