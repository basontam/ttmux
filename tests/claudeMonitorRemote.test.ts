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
vi.mock('../src/main/floatingBall', () => ({
  clearPendingApprovals: vi.fn(),
  pushBallEvent: vi.fn(),
  getFloatingBallWindow: () => null,
}))

import { setupClaudeMonitorIPC, REMOTE_STALE_MS } from '../src/main/claudeMonitor'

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
    setupClaudeMonitorIPC()
  })
  afterEach(async () => {
    for (const id of [7, 8, 9, 10, 11, 12]) {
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

  it('claude:bind replaces a remote monitor with a fresh local one', async () => {
    await handlers.get('claude:ingest')!({}, 10, statusJson)
    const st = await handlers.get('claude:bind')!({}, 10, 'C:\\proj\\nonexistent-dir-for-test')
    expect(st.source).not.toBe('remote')
    expect(st.sessionId).toBeNull()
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

  it('setActivePane stores the id; non-numbers are ignored', async () => {
    await handlers.get('claude:setActivePane')!({}, 7)
    expect(await handlers.get('claude:getActivePane')!({})).toBe(7)
    await handlers.get('claude:setActivePane')!({}, 'x' as any)
    expect(await handlers.get('claude:getActivePane')!({})).toBe(7)
    await handlers.get('claude:setActivePane')!({}, 12)
    expect(await handlers.get('claude:getActivePane')!({})).toBe(12)
  })
})
