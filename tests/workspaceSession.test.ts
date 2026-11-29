import { describe, expect, it } from 'vitest'
import { applyExternalWorkspaceMetadata, assignMissingBufferKeys, restoreWorkspacePanes, serializeWorkspaceSession } from '../src/renderer/utils/workspaceSession'
import type { PaneInfo, Workspace } from '../src/renderer/App'
import { directAttachTarget } from '../src/shared/remoteWorkspace'

const workspace = (): Workspace => ({ id: 7, uuid: 'ws-test', name: '远端任务', unread: false,
  splits: { type: 'split', direction: 'horizontal', ratio: .6,
    first: { type: 'leaf', paneId: 2 }, second: { type: 'leaf', paneId: 5 } }, activePaneId: 5,
  cwd: 'D:/项目', topic: '同步远端 Claude 会话', gitBranch: 'feat/remote-usage-relay' })
const pane = (id: number, command?: string): PaneInfo => ({ id, ptyId: 900 + id, title: '终端', cwd: 'D:/项目',
  type: 'terminal', bufferKey: 'stable-' + id, restoreCommand: command, startupCommand: '不能落盘的临时状态' })

describe('工作区任务恢复', () => {
  it('跨运行时 ID 恢复远端与本地命令、活跃 pane 和稳定缓冲键', () => {
    const ws = workspace()
    const command = "ssh -t ttmux-test.invalid 'tmux attach-session -t serversync-example'"
    const local = 'codex resume aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    const saved = serializeWorkspaceSession([ws], new Map([[2, pane(2, command)], [5, pane(5, local)]]), ws.id)
    expect(JSON.stringify(saved)).not.toContain('ptyId')
    expect(JSON.stringify(saved)).not.toContain('startupCommand')
    expect(saved.workspaces[0].activePaneIndex).toBe(1)
    const next = workspace()
    let id = 100
    const restored = restoreWorkspacePanes(saved.workspaces[0], next, () => ++id)
    expect(restored.map(p => p.id)).toEqual([101, 102])
    expect(restored.map(p => p.ptyId)).toEqual([null, null])
    expect(restored.map(p => p.startupCommand)).toEqual([undefined, local])
    expect(restored[0].remote?.session).toBe('serversync-example')
    expect(restored[0].restoreCommand).toBeUndefined()
    expect(restored.map(p => p.bufferKey)).toEqual(['stable-2', 'stable-5'])
    expect(next.activePaneId).toBe(102)
    expect(next.topic).toBe('同步远端 Claude 会话')
  })

  it('只恢复旧 SSH 记录中明确命名的 tmux，不重放原命令或丢弃 SSH 路由选项', () => {
    expect(directAttachTarget("ssh.exe -tt 'demo' 'exec tmux attach -t =预算'")).toMatchObject({host:'demo',session:'预算'})
    for (const cmd of ['ssh -t host', 'ssh -t host tmux a', 'ssh -p 2222 -t host tmux a -t demo',
      "ssh -t host 'tmux attach -t demo; echo next'", 'ssh -t host tmux new-session -s demo']) {
      expect(directAttachTarget(cmd)).toBeUndefined()
      const ws = workspace()
      const saved = serializeWorkspaceSession([ws], new Map([[2,pane(2,cmd)],[5,pane(5)]]),ws.id)
      const restored = restoreWorkspacePanes(saved.workspaces[0],ws,() => 42)[0]
      expect(restored.remote).toBeUndefined()
      expect(restored.startupCommand).toBeUndefined()
      expect(restored.restoreCommand).toBe(cmd)
    }
  })

  it('外部启动器切换到无路径会话时清除旧文件夹、分支和话题', () => {
    const next = applyExternalWorkspaceMetadata(workspace(), '', '')
    expect(next.cwd).toBe('')
    expect(next.gitBranch).toBeUndefined()
    expect(next.topic).toBeUndefined()
  })

  it('旧版仅有布局时恢复目录和旧缓冲键，但不猜测或重放任务', () => {
    const ws = workspace()
    const restored = restoreWorkspacePanes({ uuid: ws.uuid, name: ws.name, cwd: ws.cwd!, splitLayout: ws.splits }, ws, () => 50)
    expect(restored.map(p => p.bufferKey)).toEqual(['ws-test-0', 'ws-test-1'])
    expect(restored.every(p => !p.startupCommand && p.cwd === 'D:/项目')).toBe(true)
  })

  it('分屏重排不会重新编号缓冲键，只给新增 pane 分配键', () => {
    const panes = new Map([[2, pane(2)], [5, pane(5)], [8, { ...pane(8), bufferKey: undefined }]])
    const updated = assignMissingBufferKeys(panes, [5, 8, 2], () => 'unique-new')
    expect(updated.get(2)?.bufferKey).toBe('stable-2')
    expect(updated.get(5)?.bufferKey).toBe('stable-5')
    expect(updated.get(8)?.bufferKey).toBe('unique-new')
    expect(panes.get(8)?.bufferKey).toBeUndefined()
    expect(assignMissingBufferKeys(updated, [5, 2, 8], () => 'unused')).toBe(updated)
  })

  it('浏览器恢复 URL 而不执行终端命令', () => {
    const ws = workspace()
    const browser: PaneInfo = { ...pane(2, '不能执行'), type: 'browser', url: 'https://example.com' }
    const saved = serializeWorkspaceSession([ws], new Map([[2, browser], [5, pane(5)]]), ws.id)
    let id = 200
    const restored = restoreWorkspacePanes(saved.workspaces[0], ws, () => ++id)
    expect(restored[0].url).toBe(browser.url)
    expect(restored[0].startupCommand).toBeUndefined()
  })

  it('不存在的 pane 不写入不完整快照', () => {
    expect(() => serializeWorkspaceSession([workspace()], new Map(), 7)).toThrow('不存在的终端')
  })
})
