import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// vi.mock 会被提升到 import 之前，工厂里引用的变量必须用 vi.hoisted 声明
const handlers = vi.hoisted(() => new Map<string, (...args: any[]) => any>())

vi.mock('electron', () => ({
  app: { on: vi.fn() },
  ipcMain: {
    handle: (channel: string, fn: (...args: any[]) => any) => { handlers.set(channel, fn) },
    removeHandler: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => [] },
}))
const clearPendingApprovals = vi.hoisted(() => vi.fn())
vi.mock('../src/main/floatingBall', () => ({
  clearPendingApprovals,
  pushBallEvent: vi.fn(),
  getFloatingBallWindow: () => null,
}))

import { setupClaudeMonitorIPC, REMOTE_STALE_MS, REMOTE_BIND_GRACE_MS } from '../src/main/claudeMonitor'

const statusJson = JSON.stringify({
  v: 1, kind: 'status', sid: 'sess-123', host: 'srv01', cwd: '/home/u/proj', ts: 1,
  model: 'claude-opus-5',
  ctx: { used_pct: 42.5, size: 1000000, input: 2, cache_create: 13046, cache_read: 26351, out_total: 4521 },
  cost: 0.12, limits: { five_hour: { used_pct: 12, resets_at: 1 } },
})

describe('claudeMonitor remote ingest', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    handlers.clear()
    clearPendingApprovals.mockClear()
    setupClaudeMonitorIPC()
  })
  afterEach(async () => {
    for (const id of [7, 8, 9, 10, 11, 12, 13, 14]) {
      await handlers.get('claude:unbind')?.({}, id)
    }
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('ingest creates a remote monitor visible through claude:state', async () => {
    await handlers.get('claude:ingest')!({}, 7, statusJson)
    const st = await handlers.get('claude:state')!({}, 7)
    expect(st.source).toBe('remote')
    expect(st.sessionId).toBe('sess-123')
    expect(st.host).toBe('srv01')
    expect(st.hookUsedPercentage).toBe(42.5)
    expect(st.contextTokens).toBe(39399)
    expect(st.rateLimits.fiveHour.usedPct).toBe(12)
  })

  it('ignores garbage without creating a monitor', async () => {
    await handlers.get('claude:ingest')!({}, 8, 'garbage')
    expect(await handlers.get('claude:state')!({}, 8)).toBeNull()
  })

  it('records a usage snapshot on status', async () => {
    await handlers.get('claude:ingest')!({}, 9, statusJson)
    const hist = await handlers.get('claude:usageHistory')!({}, 9)
    expect(hist.length).toBe(1)
    expect(hist[0].contextTokens).toBe(39399)
    expect(hist[0].costUsd).toBe(0.12)
  })

  it('claude:bind keeps a live remote monitor within the grace window, replaces it afterwards', async () => {
    await handlers.get('claude:ingest')!({}, 10, statusJson)
    const kept = await handlers.get('claude:bind')!({}, 10, 'C:\\proj\\nonexistent-dir-for-test')
    expect(kept.source).toBe('remote')
    expect(kept.sessionId).toBe('sess-123')
    vi.advanceTimersByTime(REMOTE_BIND_GRACE_MS + 1000)
    const replaced = await handlers.get('claude:bind')!({}, 10, 'C:\\proj\\nonexistent-dir-for-test')
    expect(replaced.source).not.toBe('remote')
    expect(replaced.sessionId).toBeNull()
  })

  it('stale remote monitors are dropped by the poll loop', async () => {
    await handlers.get('claude:ingest')!({}, 11, statusJson)
    vi.advanceTimersByTime(REMOTE_STALE_MS + 2000)
    expect(await handlers.get('claude:state')!({}, 11)).toBeNull()
  })

  it('fresh remote monitors survive the poll loop', async () => {
    await handlers.get('claude:ingest')!({}, 12, statusJson)
    vi.advanceTimersByTime(5000)
    expect((await handlers.get('claude:state')!({}, 12)).sessionId).toBe('sess-123')
  })

  it('a remote session going busy does not clear pending local approvals', async () => {
    await handlers.get('claude:ingest')!({}, 13, JSON.stringify({ v: 1, kind: 'prompt', sid: 'sess-9', host: 'h', cwd: '', ts: 0 }))
    vi.advanceTimersByTime(2000)
    expect(clearPendingApprovals).not.toHaveBeenCalled()
  })

  it('records a snapshot for any usage-bearing payload, not only status', async () => {
    await handlers.get('claude:ingest')!({}, 14, JSON.stringify({ ...JSON.parse(statusJson), kind: 'stop' }))
    const hist = await handlers.get('claude:usageHistory')!({}, 14)
    expect(hist.length).toBe(1)
  })

  it('setActivePane stores the id; non-numbers are ignored', async () => {
    await handlers.get('claude:setActivePane')!({}, 7)
    expect(await handlers.get('claude:getActivePane')!({})).toBe(7)
    await handlers.get('claude:setActivePane')!({}, 'x' as any)
    expect(await handlers.get('claude:getActivePane')!({})).toBe(7)
    await handlers.get('claude:setActivePane')!({}, 12)
    expect(await handlers.get('claude:getActivePane')!({})).toBe(12)
  })
})
