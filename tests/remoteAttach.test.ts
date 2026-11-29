import { describe, it, expect, vi } from 'vitest'
import { attachScript, proofScript, verifyProof, resolveSession, issueLaunchTicket, RemoteAttach, sshExecutable } from '../src/main/remoteAttach'
import { binding } from '../src/shared/remoteWorkspace'
import { legacyLaunch } from '../src/shared/remoteWorkspace'
import { execFileSync } from 'child_process'
import { chmodSync, mkdtempSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const remote = { host: 'test-host', session: 'Budget Q1' }
const identity = '101:$2:123456'
describe('attach-only transport', () => {
  it('reconnects a generated binding only to a unique live tmux with the full Claude UUID', () => {
    const id = '01234567-89ab-4cde-8fab-0123456789ab'
    const target = {host:'fixture',session:'serversync-generated',claudeSessionId:id}
    const name = 'Project A--' + id
    const listing = '101:$0:99 Project A\n' + identity + ' ' + name
    expect(resolveSession(target, listing)).toMatchObject({session:name, identity})
    expect(resolveSession(target, '101:$0:99 Project A--' + id + '-old')).toBeUndefined()
    expect(() => resolveSession(target, listing + '\n101:$3:77 Other--' + id)).toThrow(/多个/)
    expect(() => resolveSession({...target,identity:'101:$3:77'}, listing)).toThrow(/已更换/)
  })
  it.skipIf(process.platform !== 'win32')('starts Windows OpenSSH in a PTY without connecting to a host', async () => {
    const pty = await import('node-pty')
    const term = pty.spawn(sshExecutable, ['-V'], { cols: 80, rows: 24 })
    let output = ''
    term.onData(data => { output += data })
    const exitCode = await new Promise<number>(resolve => term.onExit(event => resolve(event.exitCode)))
    expect(exitCode).toBe(0)
    expect(output).toContain('OpenSSH')
  })
  it('uses the existing UUID session even on the first ServerSync launch request', async () => {
    const id = '01234567-89ab-4cde-8fab-0123456789ab'
    const token = '0123456789abcdef'.repeat(2)
    const target = { host: 'fixture', session: 'serversync-generated', claudeSessionId: id }
    const actual = 'Project A--' + id
    const script = `if tmux has-session -t '=serversync-generated' 2>/dev/null; then echo 'serversync-client:${token}'; else tmux new-session; fi`
    const ticket = issueLaunchTicket("ssh -t 'fixture' '" + script.replaceAll("'", "''") + "'")
    expect(ticket).toBeDefined()
    const spawn = vi.fn(() => ({ onData: vi.fn(), onExit: vi.fn(), kill: vi.fn() }) as any)
    const probe = vi.fn().mockResolvedValueOnce(identity + ' ' + actual).mockResolvedValueOnce(token + ' ' + identity)
    const client = new RemoteAttach(target, { spawn, probe }, () => {}, () => {}, 80, 24, ticket)
    try {
      client.request()
      await vi.waitFor(() => expect(client.status.phase).toBe('connected'))
      expect(spawn).toHaveBeenCalledWith(expect.arrayContaining([attachScript({ ...target, session: actual, identity }, token)]), 80, 24)
      expect(client.connectedSession).toBe(actual)
      expect(client.target.session).toBe(target.session)
    } finally {
      client.close()
    }
  })
  it('recognizes a ServerSync launch ticket but saves no bootstrap code in its binding', () => {
    const token = 'abcdef09'.repeat(4)
    const script =
      "if tmux has-session -t '=serversync-budget' 2>/dev/null; then exec sh -c 'tmux attach-session' 'serversync-client:" +
      token +
      "'; else false; fi"
    const cmd = "ssh -t 'example' '" + script.replace(/'/g, "''") + "'"
    expect(legacyLaunch(cmd)?.remote).toEqual({ host: 'example', session: 'serversync-budget' })
    expect(legacyLaunch('ssh example echo ok')).toBeUndefined()
  })
  it.skipIf(process.platform === 'win32')(
    'executes the attach wrapper against a fake tmux, not a real host',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'ttmux-attach-test-'))
      try {
        const bin = join(dir, 'tmux')
        writeFileSync(
          bin,
          '#!/bin/sh\ncase "$1" in has-session) exit 0;; display-message) echo \'101:$2:123456\';; attach-session) printf "%s" "$3";; *) exit 99;; esac\n',
        )
        chmodSync(bin, 0o700)
        const options = {
          encoding: 'utf8' as const,
          env: { ...process.env, PATH: dir + ':' + process.env.PATH },
        }
        expect(execFileSync('/bin/sh', ['-c', attachScript({ ...remote, identity }, 'abcd')], options)).toBe(
          '$2',
        )
        expect(() =>
          execFileSync(
            '/bin/sh',
            ['-c', attachScript({ ...remote, identity: '100:$2:123456' }, 'abcd')],
            options,
          ),
        ).toThrow()
        execFileSync('/bin/sh', ['-n', '-c', proofScript(remote, 'abcd')], options)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )
  it('serializes three attempts, promotes manual reconnect, cancels a queued pane on close', async () => {
    const order: string[] = []
    let release = () => {}
    function create(session: string) {
      let token = ''
      return new RemoteAttach(
        { ...remote, session },
        {
          spawn: (args) => {
            order.push(session)
            token = args.at(-1)!.match(/serversync-client:([0-9a-f]+)/)![1]
            return { onData: vi.fn(), onExit: vi.fn(), kill: vi.fn() } as any
          },
          probe: () =>
            new Promise((resolve) => {
              release = () => resolve(token + ' ' + identity)
            }),
        },
        () => {},
        () => {},
        80,
        24,
      )
    }
    const clients = ['A', 'B', 'C', 'D'].map(create)
    try {
      clients.forEach((c) => c.request())
      clients[2].request(true)
      clients[3].close()
      expect(order).toEqual(['A'])
      release()
      await new Promise((r) => setTimeout(r, 0))
      expect(order).toEqual(['A', 'C'])
      release()
      await new Promise((r) => setTimeout(r, 0))
      expect(order).toEqual(['A', 'C', 'B'])
      release()
      await new Promise((r) => setTimeout(r, 0))
      expect(clients.slice(0, 3).every((c) => c.status.phase === 'connected')).toBe(true)
    } finally {
      clients.forEach((c) => c.close())
    }
  })
  it('never creates, detaches another client, or launches Claude; pins the verified incarnation', () => {
    const cmd = attachScript({ ...remote, identity }, 'abc')
    expect(cmd).toContain('has-session')
    expect(cmd).toContain(identity)
    expect(cmd).not.toMatch(/new-session|attach-session -d|claude|send-keys/)
    expect(proofScript(remote, 'abc')).toContain('list-clients')
    expect(verifyProof('other ' + identity, 'abc')).toBeUndefined()
    expect(verifyProof('abc ' + identity, 'abc', '102:$2:123456')).toBeUndefined()
    expect(verifyProof('abc ' + identity, 'abc')).toBe(identity)
    expect(() => binding({ ...remote, host: '-proxy' })).toThrow()
  })
  it('holds input before proof, retries a dropped client once, pauses when same name is replaced', async () => {
    vi.useFakeTimers()
    let exit!: (e: { exitCode: number }) => void
    let finish!: (s: string) => void
    let token = ''
    const write = vi.fn()
    const spawn = vi.fn((args: string[]) => {
      token = args.at(-1)!.match(/serversync-client:([0-9a-f]+)/)![1]
      return {
        onData: vi.fn(),
        onExit: (cb: any) => {
          exit = cb
        },
        kill: vi.fn(),
        write,
        resize: vi.fn(),
      } as any
    })
    const client = new RemoteAttach(
      remote,
      {
        spawn,
        probe: () =>
          new Promise((r) => {
            finish = r
          }),
      },
      () => {},
      () => {},
      80,
      24,
    )
    try {
      client.request()
      client.request(true)
      client.write('draft')
      expect(spawn).toHaveBeenCalledTimes(1)
      expect(write).not.toHaveBeenCalled()
      finish(token + ' ' + identity)
      await vi.advanceTimersByTimeAsync(0)
      expect(client.status.phase).toBe('connected')
      exit({ exitCode: 255 })
      expect(client.status.phase).toBe('waiting')
      await vi.advanceTimersByTimeAsync(1600)
      expect(spawn).toHaveBeenCalledTimes(2)
      expect(spawn.mock.calls[1][0].at(-1)).toContain(identity)
      exit({ exitCode: 45 })
      finish('')
      await vi.advanceTimersByTimeAsync(65000)
      expect(client.status.phase).toBe('paused')
      expect(spawn).toHaveBeenCalledTimes(2)
    } finally {
      client.close()
      vi.useRealTimers()
    }
  })
})
