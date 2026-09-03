import React, { useEffect, useState, useRef, useCallback } from 'react'
import { useBallStateMachine, type BallEventLike } from './useBallStateMachine'

interface ClaudeState {
  sessionId?: string | null
  model?: string | null
  isWorking?: boolean
  contextTokens: number
  contextLimit: number
  hookUsedPercentage?: number | null
  currentTool?: string | null
  outputTokens?: number
  todos?: { content: string; status: string }[]
  host?: string
  rateLimits?: {
    fiveHour?: { usedPct: number; resetsAt: number | null }
    sevenDay?: { usedPct: number; resetsAt: number | null }
  }
}

interface ApprovalRequest {
  id: number
  tool: string
  toolInput: any
  hookEvent?: string
  timestamp: number
  silent?: boolean
}

interface BallSettings {
  doNotDisturb: boolean
  dndStart?: string
  dndEnd?: string
  clickThrough: boolean
  size: 64 | 96 | 128
  dndActiveNow: boolean
}

export default function FloatingBallApp() {
  const [states, setStates] = useState<Record<number, ClaudeState>>({})
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalRequest[]>([])
  const [showPopup, setShowPopup] = useState(false)
  const [customInput, setCustomInput] = useState('')
  // B1：非审批事件（error / done）
  const [ballEvents, setBallEvents] = useState<BallEventLike[]>([])
  // B1：多审批时用户当前查看的是第几条
  const [approvalIndex, setApprovalIndex] = useState(0)
  // B4：设置
  const [settings, setSettings] = useState<BallSettings>({
    doNotDisturb: false, clickThrough: false, size: 64, dndActiveNow: false,
  })
  // B5：hover 迷你会话面板
  const [showSessions, setShowSessions] = useState(false)
  // 主窗口当前活跃的 pane；悬浮球优先显示它的会话
  const [activePaneId, setActivePaneId] = useState<number | null>(null)
  const hoverTimerRef = useRef<number | null>(null)

  const sloshVelocity = useRef(0)
  const sloshAngle = useRef(0)

  const waveRef = useRef<SVGPathElement>(null)
  const wave2Ref = useRef<SVGPathElement>(null)
  const glowRef = useRef<SVGCircleElement>(null)
  const crabRef = useRef<SVGGElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const ballWrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const fb = (window as any).floatingBall
    fb?.onStateUpdate((s: Record<number, ClaudeState>) => setStates(s))
    fb?.onMoved((dx: number) => {
      sloshVelocity.current += Math.max(-12, Math.min(12, dx * 1.5))
    })
    fb?.onApprovalNew((approval: ApprovalRequest) => {
      setPendingApprovals(prev => [...prev, approval])
      // B4：免打扰生效时只涨角标，不自动弹卡
      if (!approval.silent) {
        setApprovalIndex(0)
        setShowPopup(true)
      }
    })
    fb?.onApprovalCount((count: number) => {
      setPendingApprovals(prev => {
        if (count === 0) return []
        if (count < prev.length) return prev.slice(-count)
        return prev
      })
      if (count === 0) setShowPopup(false)
    })
    // B1：事件队列
    fb?.onBallEvents((evts: BallEventLike[]) => setBallEvents(evts || []))
    // B4：设置
    fb?.getSettings?.().then((s: BallSettings) => { if (s) setSettings(s) }).catch(() => {})
    fb?.onSettings?.((s: BallSettings) => { if (s) setSettings(s) })
    fb?.getActivePane?.().then((id: number | null) => { if (typeof id === 'number') setActivePaneId(id) }).catch(() => {})
    fb?.onActivePane?.((id: number) => setActivePaneId(id))
  }, [])

  // 多审批时索引越界保护（其他会话被外部清空的情况）
  useEffect(() => {
    if (approvalIndex >= pendingApprovals.length) setApprovalIndex(0)
  }, [pendingApprovals.length, approvalIndex])

  // B2：状态机 —— 输入全部来自已有数据
  const { state: ballState, intensity } = useBallStateMachine({
    states,
    approvalCount: pendingApprovals.length,
    events: ballEvents,
  })

  // 优先显示当前活跃 pane 的会话；它没有会话时，才退回"正在工作的会话，否则占比最高的会话"
  const activeSessions = Object.values(states).filter(s => s.sessionId)
  const workingSession = activeSessions.find(s => s.isWorking || s.currentTool)
  const currentSession = activePaneId != null ? states[activePaneId] : undefined
  const activeState = (currentSession && currentSession.sessionId)
    ? currentSession
    : workingSession || (activeSessions.length > 0
    ? activeSessions.reduce((max, s) => {
        const maxRatio = max.hookUsedPercentage != null ? max.hookUsedPercentage / 100
          : max.contextLimit > 0 ? max.contextTokens / max.contextLimit : 0
        const sRatio = s.hookUsedPercentage != null ? s.hookUsedPercentage / 100
          : s.contextLimit > 0 ? s.contextTokens / s.contextLimit : 0
        return sRatio > maxRatio ? s : max
      })
    : null)

  const ctxRatio = activeState
    ? (activeState.hookUsedPercentage != null
        ? activeState.hookUsedPercentage / 100
        : activeState.contextLimit > 0 ? activeState.contextTokens / activeState.contextLimit : 0)
    : 0

  let waterStatus: 'normal' | 'warning' | 'critical' = 'normal'
  if (ctxRatio > 0.7) waterStatus = 'warning'
  if (ctxRatio > 0.9) waterStatus = 'critical'

  // B2：光环状态由状态机决定（替代原先只看 isWorking/审批数的两分法）
  const glowStatus: BallGlow =
    ballState === 'waiting' ? 'approval'
    : ballState === 'alert' ? 'alert'
    : ballState === 'celebrate' ? 'celebrate'
    : ballState === 'working' ? 'working'
    : 'idle'

  const waterLevel = Math.max(0, Math.min(100, ctxRatio * 100))
  const statusRef = useRef(glowStatus)
  const waterLevelRef = useRef(waterLevel)
  const intensityRef = useRef(intensity)
  statusRef.current = glowStatus
  waterLevelRef.current = waterLevel
  intensityRef.current = intensity

  // ─── 60fps 动画循环 ───
  useEffect(() => {
    let animId: number
    let lastTime = performance.now()

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05)
      lastTime = now
      const curStatus = statusRef.current
      const curLevel = waterLevelRef.current

      const omega0 = 12
      const zeta = 0.35
      const accel = -(omega0 * omega0) * sloshAngle.current - 2 * zeta * omega0 * sloshVelocity.current
      sloshVelocity.current += accel * dt
      sloshAngle.current += sloshVelocity.current * dt
      if (Math.abs(sloshAngle.current) < 0.01 && Math.abs(sloshVelocity.current) < 0.05) {
        sloshAngle.current = 0
        sloshVelocity.current = 0
      }

      const ratio = curLevel / 100
      const correctedRatio = Math.pow(ratio, 1.35)
      const baseY = 64 - correctedRatio * 56 - 4
      const t = now / 1000
      // B2：working 时波速与幅度随 intensity（输出 token 速率）提升 —— 让"忙"看得见
      const inten = intensityRef.current
      const speed = curStatus === 'working' ? 1 + inten * 2 : 1
      const amp = curStatus === 'working' ? 1 + inten * 1.2 : 1
      const tilt = sloshAngle.current * 4.5
      const w1 = Math.sin(t * 2.5 * speed) * 1.0 * amp
      const w2 = Math.sin(t * 4.2 * speed + 1.3) * 0.5 * amp
      const w3 = Math.sin(t * 6.8 * speed + 2.7) * 0.3 * amp
      const curvature = sloshAngle.current * 2.5
      const y0 = baseY + tilt + w1 + w3
      const y1 = baseY + tilt * 0.3 - curvature + w2
      const y2 = baseY - curvature * 0.5 + w1 + w2
      const y3 = baseY - tilt * 0.3 + curvature + w2
      const y4 = baseY - tilt + w1 - w3
      const path1 = `M0,${y0} C12,${y1} 24,${y2} 32,${y2} C40,${y2} 52,${y3} 64,${y4} L64,64 L0,64 Z`

      const w1b = Math.sin(t * 2.5 * speed + 0.8) * 0.8 * amp
      const w2b = Math.sin(t * 4.2 * speed + 2.5) * 0.4 * amp
      const y0b = baseY + tilt * 0.7 + w1b + 1.5
      const y2b = baseY - curvature * 0.3 + w1b + w2b + 1.5
      const y4b = baseY - tilt * 0.7 + w1b + 1.5
      const path2 = `M0,${y0b} C16,${y2b - 0.5} 48,${y2b + 0.5} 64,${y4b} L64,64 L0,64 Z`

      if (waveRef.current) waveRef.current.setAttribute('d', path1)
      if (wave2Ref.current) wave2Ref.current.setAttribute('d', path2)

      if (curStatus !== 'idle') {
        // B2：各状态的呼吸/闪烁节奏
        const periods: Record<string, number> = {
          working: Math.max(0.5, 1.5 - inten * 0.9),   // 越忙闪越快
          approval: 0.3,
          alert: 0.25,
          celebrate: 0.5,
        }
        const period = periods[curStatus] || 1.2
        const breath = (Math.sin(t / period * Math.PI * 2) + 1) / 2
        const opacity = 0.25 + breath * 0.75
        if (glowRef.current) { glowRef.current.style.opacity = String(opacity); glowRef.current.style.display = '' }
        if (crabRef.current) crabRef.current.style.opacity = String(0.4 + breath * 0.6)
        if (svgRef.current) {
          if (curStatus === 'alert') {
            // alert：左右抖动，比缩放更抓眼
            const shake = Math.sin(t * 26) * 3
            svgRef.current.style.transform = `translateX(${shake}px)`
          } else if (curStatus === 'celebrate') {
            // celebrate：轻微上跳
            const hop = Math.abs(Math.sin(t * 5)) * 5
            svgRef.current.style.transform = `translateY(${-hop}px) scale(${1 + breath * 0.05})`
          } else {
            svgRef.current.style.transform = `scale(${1 + breath * 0.03})`
          }
        }
      } else {
        if (glowRef.current) glowRef.current.style.display = 'none'
        if (crabRef.current) crabRef.current.style.opacity = '0.85'
        if (svgRef.current) svgRef.current.style.transform = 'scale(1)'
      }

      animId = requestAnimationFrame(tick)
    }
    animId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(animId)
  }, [])

  // ─── 窗口尺寸统一管理 ───
  //
  // 原实现在 7 处零散调用 resize(true/false)，结果事件气泡（error/done）
  // 那条路径**根本没人调 resize** —— 气泡渲染在球左侧，而窗口还是 64x64，
  // 于是消息提示直接被窗口边界裁掉，桌宠等于哑的。
  // 现在改成：由"当前该显示哪个面板"单一推导目标尺寸，避免再漏。
  const panelKind: 'approval' | 'sessions' | 'event' | null =
    showPopup && pendingApprovals.length > 0 ? 'approval'
    : showSessions && activeSessions.length > 0 ? 'sessions'
    : ballEvents.length > 0 ? 'event'
    : null

  // ─── 拖动保护 ───
  //
  // 根因（"球拖不动/一拖就弹回"的修复）：
  // 鼠标移入球 300ms 后 hover 逻辑会展开会话面板 → resize(true) → setBounds。
  // 而按住球拖动期间任何程序性 setBounds 都会被 Windows 视为窗口被外部改写，
  // 直接终止系统的拖动会话 —— 拖到一半窗口突然扩大/移位，拖动被打断。
  // 因此按住（含拖动）期间冻结一切窗口尺寸变更，松开后再补跑。
  const [pointerDown, setPointerDown] = useState(false)
  // ref 镜像（同步写）：handleMouseEnter 的 setTimeout 闭包里要读最新值，
  // 不能依赖 useEffect 镜像（绘制后才生效，闭包里会读到旧值）
  const pointerDownRef = useRef(false)
  const setPointerDownState = (v: boolean) => {
    pointerDownRef.current = v
    setPointerDown(v)
  }

  // drag 区域的 pointerup 可能被系统拖动接管而不派发到元素，
  // 用 window 级监听兜底，保证按住状态一定会被清除
  useEffect(() => {
    const up = () => setPointerDownState(false)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [])

  useEffect(() => {
    const fb = (window as any).floatingBall
    if (!fb?.resize) return
    // 按住/拖动期间冻结窗口尺寸（见上方"拖动保护"注释）。
    // pointerDown 进入依赖：松开后 effect 自动重跑，补上此刻应有的面板状态。
    if (pointerDown) return
    if (!panelKind) { fb.resize(false); return }

    // 各面板的实际占位（宽度含 8px 间距 + 球体）
    const ballPx = settings.size || 64
    const sizes: Record<string, { w: number; h: number }> = {
      // 审批卡：多会话切换条会多占一行
      approval: { w: 260 + 8 + ballPx, h: Math.max(ballPx, pendingApprovals.length > 1 ? 190 : 160) },
      // 会话面板：按会话数估算，最多 4 条
      sessions: { w: 260 + 8 + ballPx, h: Math.max(ballPx, 40 + Math.min(activeSessions.length, 4) * 54) },
      // 事件气泡：单条消息，矮
      event: { w: 200 + 8 + ballPx, h: Math.max(ballPx, 72) },
    }
    fb.resize(true, sizes[panelKind])
  }, [panelKind, pendingApprovals.length, activeSessions.length, settings.size, pointerDown])

  // ─── 弹窗自动隐藏（10秒无操作）───
  useEffect(() => {
    if (!showPopup || pendingApprovals.length === 0) return
    const timer = setTimeout(() => setShowPopup(false), 10000)
    return () => clearTimeout(timer)
  }, [showPopup, pendingApprovals])

  // ─── 事件气泡自动消失（12 秒后自行清掉，避免一直挡着）───
  useEffect(() => {
    if (ballEvents.length === 0) return
    const timer = setTimeout(() => {
      ;(window as any).floatingBall?.clearEvents?.()
    }, 12000)
    return () => clearTimeout(timer)
  }, [ballEvents])

  const handleClick = () => {
    if (pendingApprovals.length > 0) {
      setShowPopup(true)
    } else if (ballEvents.length > 0) {
      // B1：有 error/done 事件时，单击跳到对应 pane 并清事件
      const latest = ballEvents[ballEvents.length - 1]
      ;(window as any).floatingBall?.focusPane?.(latest.paneId)
      ;(window as any).floatingBall?.clearEvents?.()
    } else {
      ;(window as any).floatingBall?.focusMain()
    }
  }

  const handleBadgeClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    setShowPopup(true)
  }

  // B4：右键菜单
  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    ;(window as any).floatingBall?.showMenu?.()
  }

  // B5：hover 300ms 后展开迷你会话面板
  const handleMouseEnter = () => {
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current)
    hoverTimerRef.current = window.setTimeout(() => {
      // 按住（拖动）中不展开 —— 面板展开会触发窗口 setBounds，
      // 打断正在进行的拖动（见"拖动保护"注释）
      if (pointerDownRef.current) return
      // 审批卡展开时不抢位置
      if (!showPopup && activeSessions.length > 0) setShowSessions(true)
    }, 300)
  }

  const handleMouseLeave = () => {
    if (hoverTimerRef.current) { window.clearTimeout(hoverTimerRef.current); hoverTimerRef.current = null }
    if (showSessions) setShowSessions(false)
  }

  // B1：审批操作统一走当前查看的那一条（支持多会话切换）
  const currentApproval = pendingApprovals[approvalIndex] || pendingApprovals[0]

  const consumeApproval = useCallback((id: number) => {
    setPendingApprovals(prev => {
      const next = prev.filter(a => a.id !== id)
      if (next.length === 0) setShowPopup(false)
      return next
    })
    setApprovalIndex(0)
  }, [])

  const respond = useCallback((response: string) => {
    const cur = pendingApprovals[approvalIndex] || pendingApprovals[0]
    if (!cur) return
    ;(window as any).floatingBall?.respondApproval(cur.id, response)
    consumeApproval(cur.id)
  }, [pendingApprovals, approvalIndex, consumeApproval])

  const handleApprove = useCallback(() => respond('allow'), [respond])
  const handleAlwaysAllow = useCallback(() => respond('always_allow'), [respond])
  const handleDeny = useCallback(() => { respond('deny'); setCustomInput('') }, [respond])

  const handleCustomSend = useCallback(() => {
    if (!customInput.trim()) return
    respond(customInput.trim())
    setCustomInput('')
  }, [customInput, respond])

  // 保留原有的复杂审批降级路径（hook 回退到终端原生 UI）
  const handleDismissToMain = useCallback(() => {
    const cur = pendingApprovals[approvalIndex] || pendingApprovals[0]
    if (!cur) return
    ;(window as any).floatingBall?.dismissToMain(cur.id)
    consumeApproval(cur.id)
  }, [pendingApprovals, approvalIndex, consumeApproval])

  const waterColor = getWaterColor(waterStatus)
  const glowColor = getGlowColor(glowStatus)
  // B1：角标计数 = 审批 + 其他事件，审批优先体现
  const badgeCount = pendingApprovals.length || ballEvents.length
  const badgeIsApproval = pendingApprovals.length > 0
  const ballSize = settings.size || 64

  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' }}>
      {/* ── B5：hover 迷你会话面板（球左侧，审批卡未展开时才显示）── */}
      {panelKind === 'sessions' && (
        <div
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          style={{
            width: 260, marginRight: 8, background: PANEL_BG,
            borderRadius: 14, padding: '8px 10px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
            ['WebkitAppRegion' as any]: 'no-drag',
          }}
        >
          <div style={{ color: TEXT_DIM, fontSize: 10, marginBottom: 6 }}>
            {activeSessions.length} 个会话
          </div>
          {Object.entries(states)
            .filter(([, s]) => s.sessionId)
            .slice(0, 4)
            .map(([paneId, s]) => {
              const r = s.hookUsedPercentage != null
                ? s.hookUsedPercentage / 100
                : s.contextLimit > 0 ? s.contextTokens / s.contextLimit : 0
              const pct = Math.round(Math.max(0, Math.min(1, r)) * 100)
              const busy = !!(s.isWorking || s.currentTool)
              const todos = s.todos || []
              const doneCount = todos.filter(t => t.status === 'completed').length
              return (
                <div
                  key={paneId}
                  onClick={() => (window as any).floatingBall?.focusPane?.(Number(paneId))}
                  style={{
                    display: 'flex', flexDirection: 'column', gap: 3,
                    padding: '5px 6px', borderRadius: 8, cursor: 'pointer',
                    background: 'rgba(255,255,255,0.04)', marginBottom: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{
                      width: 6, height: 6, borderRadius: 3, flexShrink: 0,
                      background: busy ? '#d97756' : 'rgba(255,255,255,0.25)',
                    }} />
                    <span style={{ color: TEXT_MAIN, fontSize: 10, fontFamily: 'monospace', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {s.model || `pane ${paneId}`}{s.host ? ` @${s.host}` : ''}
                    </span>
                    {Number(paneId) === activePaneId && (
                      <span style={{ color: TEXT_DIM, fontSize: 9, flexShrink: 0 }}>当前</span>
                    )}
                    <span style={{ color: TEXT_DIM, fontSize: 10 }}>{pct}%</span>
                  </div>
                  {/* 迷你水位条 */}
                  <div style={{ height: 3, borderRadius: 2, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
                    <div style={{
                      width: `${pct}%`, height: '100%',
                      background: pct > 90 ? '#ef4444' : pct > 70 ? '#eab308' : '#10b981',
                    }} />
                  </div>
                  {s.rateLimits?.fiveHour && (
                    <span style={{ color: TEXT_DIM, fontSize: 9 }}>
                      5h {Math.round(s.rateLimits.fiveHour.usedPct)}%
                      {s.rateLimits.sevenDay ? ` · 7d ${Math.round(s.rateLimits.sevenDay.usedPct)}%` : ''}
                    </span>
                  )}
                  <span style={{ color: TEXT_DIM, fontSize: 9, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {s.currentTool
                      ? `⚙ ${s.currentTool}`
                      : todos.length > 0
                        ? `${doneCount}/${todos.length} todos`
                        : '空闲'}
                  </span>
                </div>
              )
            })}
        </div>
      )}

      {/* ── B1：事件气泡（error / done，无审批时显示）── */}
      {panelKind === 'event' && (() => {
        const latest = ballEvents[ballEvents.length - 1]
        const isErr = latest.type === 'error'
        const extra = ballEvents.length - 1
        return (
          <div
            onClick={() => {
              ;(window as any).floatingBall?.focusPane?.(latest.paneId)
              ;(window as any).floatingBall?.clearEvents?.()
            }}
            title="点击跳到该会话"
            style={{
              width: 200, marginRight: 8, background: PANEL_BG,
              borderRadius: 12, padding: '7px 10px', cursor: 'pointer',
              boxShadow: '0 2px 12px rgba(0,0,0,0.55)',
              // 左侧色条：一眼区分成功/失败，不必读文字
              borderLeft: `3px solid ${isErr ? '#ef4444' : '#10b981'}`,
              ['WebkitAppRegion' as any]: 'no-drag',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{ fontSize: 11, lineHeight: 1 }}>{isErr ? '⚠' : '✓'}</span>
              <span style={{
                color: isErr ? '#ff6b6b' : '#34d399',
                fontSize: 10, fontWeight: 600, flex: 1,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {latest.title}
              </span>
              {/* 还有其他未读事件时给个计数，避免用户以为只发生了一件事 */}
              {extra > 0 && (
                <span style={{
                  color: TEXT_DIM, fontSize: 9, background: 'rgba(255,255,255,0.1)',
                  borderRadius: 8, padding: '1px 5px', flexShrink: 0,
                }}>+{extra}</span>
              )}
              <span
                onClick={(e) => { e.stopPropagation(); (window as any).floatingBall?.clearEvents?.() }}
                style={{ color: TEXT_DIM, fontSize: 12, lineHeight: 1, padding: '0 2px', flexShrink: 0 }}
                title="忽略"
              >×</span>
            </div>
            {latest.detail && (
              <div style={{
                color: TEXT_DIM, fontSize: 9, marginTop: 3,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {latest.detail}
              </div>
            )}
          </div>
        )
      })()}

      {/* ── 审批面板（球左侧）── */}
      {panelKind === 'approval' && currentApproval && (
        <div style={{
          width: 260,
          marginRight: 8,
          background: PANEL_BG,
          borderRadius: 16,
          padding: '10px 12px',
          boxShadow: '0 4px 16px rgba(0,0,0,0.7)',
          ['WebkitAppRegion' as any]: 'no-drag',
        }}>
          {/* B1：多个审批时的会话切换条 —— 不用回主窗就能逐个处理 */}
          {pendingApprovals.length > 1 && (
            <div style={{ display: 'flex', gap: 4, marginBottom: 8, flexWrap: 'wrap' }}>
              {pendingApprovals.map((a, i) => (
                <button
                  key={a.id}
                  onClick={() => setApprovalIndex(i)}
                  style={{
                    padding: '2px 7px', borderRadius: 10, border: 'none', cursor: 'pointer',
                    background: i === approvalIndex ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.12)',
                    color: i === approvalIndex ? '#000' : 'rgba(255,255,255,0.7)',
                    fontSize: 9, fontWeight: 600,
                  }}
                  title={a.tool}
                >
                  {i + 1}
                </button>
              ))}
              <span style={{ color: TEXT_DIM, fontSize: 9, alignSelf: 'center', marginLeft: 2 }}>
                {approvalIndex + 1}/{pendingApprovals.length}
              </span>
            </div>
          )}

          {/* 工具名 + 命令摘要 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
            <span style={{ color: '#d4915c', fontSize: 11, fontFamily: 'monospace', fontWeight: 500 }}>
              {currentApproval.tool}
            </span>
            {getToolSummary(currentApproval) && (
              <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: 11, fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {getToolSummary(currentApproval)}
              </span>
            )}
          </div>

          {isComplexApproval(currentApproval) ? (
            /* 复杂审批：提示回到终端处理 */
            <>
              <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 11, marginBottom: 8, lineHeight: 1.4 }}>
                需要在终端中确认
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button onClick={handleDismissToMain} style={{
                  padding: '5px 12px', borderRadius: 20, border: 'none', cursor: 'pointer',
                  background: 'rgba(255,255,255,0.9)', color: '#000',
                  fontSize: 11, fontWeight: 500,
                }}>回到 App</button>
              </div>
            </>
          ) : (
            /* 简单审批：Deny / Always / Allow + 自定义输入 */
            <>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button onClick={handleDeny} style={{
                  padding: '5px 10px', borderRadius: 20, border: 'none', cursor: 'pointer',
                  background: 'rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.6)',
                  fontSize: 11, fontWeight: 500,
                }}>Deny</button>
                <button onClick={handleAlwaysAllow} style={{
                  padding: '5px 10px', borderRadius: 20, border: 'none', cursor: 'pointer',
                  background: 'rgba(255,255,255,0.2)', color: 'rgba(255,255,255,0.85)',
                  fontSize: 11, fontWeight: 500,
                }}>Always</button>
                <button onClick={handleApprove} style={{
                  padding: '5px 10px', borderRadius: 20, border: 'none', cursor: 'pointer',
                  background: 'rgba(255,255,255,0.9)', color: '#000',
                  fontSize: 11, fontWeight: 500,
                }}>Allow</button>
              </div>
              <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
                <input
                  value={customInput}
                  onChange={e => setCustomInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleCustomSend() }}
                  placeholder="Type something..."
                  style={{
                    flex: 1, padding: '4px 8px', borderRadius: 12,
                    background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.15)',
                    color: 'rgba(255,255,255,0.85)', fontSize: 11, outline: 'none',
                  }}
                />
                <button onClick={handleCustomSend} style={{
                  padding: '4px 8px', borderRadius: 12, border: 'none', cursor: 'pointer',
                  background: 'rgba(255,255,255,0.15)', color: 'rgba(255,255,255,0.7)',
                  fontSize: 11, fontWeight: 500,
                }}>Send</button>
              </div>
            </>
          )}
        </div>
      )}

      {/* ── 悬浮球 ── */}
      <div
        ref={ballWrapRef}
        style={{
          width: ballSize, height: ballSize, cursor: 'pointer', userSelect: 'none',
          position: 'relative', ['WebkitAppRegion' as any]: 'drag',
          // B4：穿透模式下加虚线描边，提示当前点不到球（否则用户会以为坏了）
          ...(settings.clickThrough ? { outline: '1px dashed rgba(255,255,255,0.35)', outlineOffset: -2, borderRadius: '50%' } : {}),
        }}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onPointerDown={() => setPointerDownState(true)}
        title={buildTooltip(activeState, waterLevel, ballState, settings)}
      >
        <svg ref={svgRef} width={ballSize} height={ballSize} viewBox="0 0 64 64" style={{ transition: 'transform 0.1s', position: 'relative', zIndex: 1 }}>
          <circle cx="32" cy="32" r="30" fill="#1a1a1a" />
          <defs><clipPath id="bc"><circle cx="32" cy="32" r="28" /></clipPath></defs>
          <path ref={wave2Ref} d="M0,50 L64,50 L64,64 L0,64 Z" fill={waterColor} clipPath="url(#bc)" opacity="0.35" />
          <path ref={waveRef} d="M0,50 L64,50 L64,64 L0,64 Z" fill={waterColor} clipPath="url(#bc)" opacity="0.55" />
          <circle ref={glowRef} cx="32" cy="32" r="29" fill="none" stroke={glowColor} strokeWidth="2.5"
            style={{ display: glowStatus === 'idle' ? 'none' : '', opacity: 0 }} />
          <g ref={crabRef} transform="translate(14, 16) scale(0.55)" style={{ opacity: 0.85 }}>
            <rect x="0" y="13" width="6" height="13" fill={glowStatus === 'idle' ? '#d97756' : glowColor} />
            <rect x="60" y="13" width="6" height="13" fill={glowStatus === 'idle' ? '#d97756' : glowColor} />
            <rect x="6" y="0" width="54" height="39" fill={glowStatus === 'idle' ? '#d97756' : glowColor} />
            <rect x="6" y="39" width="6" height="13" fill={glowStatus === 'idle' ? '#d97756' : glowColor} />
            <rect x="18" y="39" width="6" height="13" fill={glowStatus === 'idle' ? '#d97756' : glowColor} />
            <rect x="42" y="39" width="6" height="13" fill={glowStatus === 'idle' ? '#d97756' : glowColor} />
            <rect x="54" y="39" width="6" height="13" fill={glowStatus === 'idle' ? '#d97756' : glowColor} />
            <rect x="12" y="13" width="6" height="7" fill="#1a1a1a" />
            <rect x="48" y="13" width="6" height="7" fill="#1a1a1a" />
          </g>
          <circle cx="32" cy="32" r="30" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
        </svg>

        {/* B4：免打扰时的小月亮标记 */}
        {settings.dndActiveNow && (
          <div style={{
            position: 'absolute', bottom: 1, left: 1, zIndex: 10,
            fontSize: 9, lineHeight: 1, opacity: 0.75,
            ['WebkitAppRegion' as any]: 'no-drag',
          }} title="免打扰中：只显示角标，不弹审批卡">🌙</div>
        )}

        {/* 数字 badge —— 审批为红色，普通事件为蓝灰 */}
        {badgeCount > 0 && (
          <div onClick={handleBadgeClick} style={{
            position: 'absolute', top: 2, right: 2, zIndex: 10,
            minWidth: 16, height: 16, borderRadius: 8,
            backgroundColor: badgeIsApproval ? '#ef4444' : '#6b7280', color: 'white',
            fontSize: 10, fontWeight: 'bold',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '0 3px', cursor: 'pointer',
            boxShadow: '0 1px 3px rgba(0,0,0,0.5)',
            ['WebkitAppRegion' as any]: 'no-drag',
          }}>
            {badgeCount > 99 ? '99+' : badgeCount}
          </div>
        )}
      </div>
    </div>
  )
}

// ─── B6：面板配色常量（原先散落写死 '#000'，集中管理便于后续接主题）───
const PANEL_BG = 'rgba(18,18,18,0.96)'
const TEXT_MAIN = 'rgba(255,255,255,0.85)'
const TEXT_DIM = 'rgba(255,255,255,0.45)'

type BallGlow = 'idle' | 'working' | 'approval' | 'alert' | 'celebrate'

function buildTooltip(
  activeState: ClaudeState | null,
  waterLevel: number,
  ballState: string,
  settings: BallSettings,
): string {
  const parts: string[] = []
  parts.push(activeState ? `${waterLevel.toFixed(0)}% context` : 'No session')
  if (activeState?.host) parts.push(`@${activeState.host}`)
  if (activeState?.rateLimits?.fiveHour) parts.push(`5h ${activeState.rateLimits.fiveHour.usedPct.toFixed(0)}%`)
  const stateLabel: Record<string, string> = {
    idle: '空闲', working: '执行中', waiting: '等待审批',
    alert: '出现错误', celebrate: '任务完成',
  }
  if (stateLabel[ballState]) parts.push(stateLabel[ballState])
  if (settings.dndActiveNow) parts.push('免打扰中')
  if (settings.clickThrough) parts.push('穿透模式')
  parts.push('右键菜单')
  return parts.join(' · ')
}

function getToolSummary(approval: ApprovalRequest): string {
  const input = approval.toolInput
  if (typeof input === 'string') return input.slice(0, 80)
  if (!input || typeof input !== 'object') return ''
  // Bash: show command
  if (input.command) return input.command.slice(0, 80)
  // Write/Edit/Read: show file path
  if (input.file_path) return input.file_path
  // Grep: show pattern
  if (input.pattern) return `/${input.pattern}/`
  // fallback: first string value
  const firstVal = Object.values(input).find(v => typeof v === 'string' && v.length > 0)
  return typeof firstVal === 'string' ? firstVal.slice(0, 80) : ''
}

// 复杂审批判断：PermissionRequest 类型可以用 Allow/Deny 处理；
// 其他类型（如 Notification、多选确认等）需要回到主界面操作。
// 三层检测，无需穷举工具名：
//   1. hookEvent 不是 PermissionRequest（如 Notification）
//   2. 工具名是 AskUserQuestion（已知交互式工具）
//   3. 结构检测：toolInput 含 question 或 options 字段 → 交互式，非权限请求
function isComplexApproval(approval: ApprovalRequest): boolean {
  if (approval.hookEvent !== 'PermissionRequest') return true
  if (approval.tool === 'AskUserQuestion') return true
  const input = approval.toolInput
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    if ('question' in input || 'options' in input) return true
  }
  return false
}

function getWaterColor(status: 'normal' | 'warning' | 'critical'): string {
  switch (status) {
    case 'warning': return '#eab308'
    case 'critical': return '#ef4444'
    default: return '#10b981'
  }
}

function getGlowColor(status: BallGlow): string {
  switch (status) {
    case 'working': return '#d97756'    // 螃蟹原色
    case 'approval': return '#c4583a'   // 加深螃蟹色
    case 'alert': return '#ef4444'      // B2：错误 —— 红
    case 'celebrate': return '#10b981'  // B2：完成 —— 绿
    default: return '#e8825a'
  }
}
