import React, { useEffect, useState, useRef, useCallback } from 'react'

interface ClaudeState {
  sessionId?: string | null
  model?: string | null
  isWorking?: boolean
  contextTokens: number
  contextLimit: number
  hookUsedPercentage?: number | null
  currentTool?: string | null
}

interface ApprovalRequest {
  id: number
  tool: string
  toolInput: any
  timestamp: number
}

export default function FloatingBallApp() {
  const [states, setStates] = useState<Record<number, ClaudeState>>({})
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalRequest[]>([])
  const [showPopup, setShowPopup] = useState(false)
  const [customInput, setCustomInput] = useState('')
  const sloshVelocity = useRef(0)
  const sloshAngle = useRef(0)

  const waveRef = useRef<SVGPathElement>(null)
  const wave2Ref = useRef<SVGPathElement>(null)
  const glowRef = useRef<SVGCircleElement>(null)
  const crabRef = useRef<SVGGElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const fb = (window as any).floatingBall
    fb?.onStateUpdate((s: Record<number, ClaudeState>) => setStates(s))
    fb?.onMoved((dx: number) => {
      sloshVelocity.current += Math.max(-12, Math.min(12, dx * 1.5))
    })
    fb?.onApprovalNew((approval: ApprovalRequest) => {
      setPendingApprovals(prev => [...prev, approval])
      setShowPopup(true)
      ;(window as any).floatingBall?.resize(true)
    })
    fb?.onApprovalCount((count: number) => {
      setPendingApprovals(prev => {
        if (count === 0) return []
        if (count < prev.length) return prev.slice(-count)
        return prev
      })
      if (count === 0) {
        setShowPopup(false)
        ;(window as any).floatingBall?.resize(false)
      }
    })
  }, [])

  // 优先取正在工作的 session，否则取上下文占比最高的
  const activeSessions = Object.values(states).filter(s => s.sessionId)
  const workingSession = activeSessions.find(s => s.isWorking || s.currentTool)
  const activeState = workingSession || (activeSessions.length > 0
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

  let glowStatus: 'idle' | 'working' | 'approval' = 'idle'
  if (activeState?.isWorking || activeState?.currentTool) glowStatus = 'working'
  if (pendingApprovals.length > 0) glowStatus = 'approval'

  const waterLevel = Math.max(0, Math.min(100, ctxRatio * 100))
  const statusRef = useRef(glowStatus)
  const waterLevelRef = useRef(waterLevel)
  statusRef.current = glowStatus
  waterLevelRef.current = waterLevel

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
      const tilt = sloshAngle.current * 4.5
      const w1 = Math.sin(t * 2.5) * 1.0
      const w2 = Math.sin(t * 4.2 + 1.3) * 0.5
      const w3 = Math.sin(t * 6.8 + 2.7) * 0.3
      const curvature = sloshAngle.current * 2.5
      const y0 = baseY + tilt + w1 + w3
      const y1 = baseY + tilt * 0.3 - curvature + w2
      const y2 = baseY - curvature * 0.5 + w1 + w2
      const y3 = baseY - tilt * 0.3 + curvature + w2
      const y4 = baseY - tilt + w1 - w3
      const path1 = `M0,${y0} C12,${y1} 24,${y2} 32,${y2} C40,${y2} 52,${y3} 64,${y4} L64,64 L0,64 Z`

      const w1b = Math.sin(t * 2.5 + 0.8) * 0.8
      const w2b = Math.sin(t * 4.2 + 2.5) * 0.4
      const y0b = baseY + tilt * 0.7 + w1b + 1.5
      const y2b = baseY - curvature * 0.3 + w1b + w2b + 1.5
      const y4b = baseY - tilt * 0.7 + w1b + 1.5
      const path2 = `M0,${y0b} C16,${y2b - 0.5} 48,${y2b + 0.5} 64,${y4b} L64,64 L0,64 Z`

      if (waveRef.current) waveRef.current.setAttribute('d', path1)
      if (wave2Ref.current) wave2Ref.current.setAttribute('d', path2)

      if (curStatus !== 'idle') {
        const periods: Record<string, number> = { working: 1.5, approval: 0.3 }
        const period = periods[curStatus] || 1.2
        const breath = (Math.sin(t / period * Math.PI * 2) + 1) / 2
        const opacity = 0.25 + breath * 0.75
        if (glowRef.current) { glowRef.current.style.opacity = String(opacity); glowRef.current.style.display = '' }
        if (crabRef.current) crabRef.current.style.opacity = String(0.4 + breath * 0.6)
        if (svgRef.current) svgRef.current.style.transform = `scale(${1 + breath * 0.03})`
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

  // ─── 弹窗自动隐藏（10秒无操作）───
  useEffect(() => {
    if (!showPopup || pendingApprovals.length === 0) return
    const timer = setTimeout(() => {
      setShowPopup(false)
      ;(window as any).floatingBall?.resize(false)
    }, 10000)
    return () => clearTimeout(timer)
  }, [showPopup, pendingApprovals])

  const handleClick = () => {
    if (pendingApprovals.length > 0) {
      setShowPopup(true)
      ;(window as any).floatingBall?.resize(true)
    } else {
      ;(window as any).floatingBall?.focusMain()
    }
  }

  const handleBadgeClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    setShowPopup(true)
    ;(window as any).floatingBall?.resize(true)
  }

  const handleApprove = useCallback(() => {
    const current = pendingApprovals[0]
    if (!current) return
    ;(window as any).floatingBall?.respondApproval(current.id, 'allow')
    setPendingApprovals(prev => prev.slice(1))
    if (pendingApprovals.length <= 1) { setShowPopup(false); (window as any).floatingBall?.resize(false) }
  }, [pendingApprovals])

  const handleAlwaysAllow = useCallback(() => {
    const current = pendingApprovals[0]
    if (!current) return
    ;(window as any).floatingBall?.respondApproval(current.id, 'always_allow')
    setPendingApprovals(prev => prev.slice(1))
    if (pendingApprovals.length <= 1) { setShowPopup(false); (window as any).floatingBall?.resize(false) }
  }, [pendingApprovals])

  const handleDeny = useCallback(() => {
    const current = pendingApprovals[0]
    if (!current) return
    ;(window as any).floatingBall?.respondApproval(current.id, 'deny')
    setPendingApprovals(prev => prev.slice(1))
    setCustomInput('')
    if (pendingApprovals.length <= 1) { setShowPopup(false); (window as any).floatingBall?.resize(false) }
  }, [pendingApprovals])

  const handleCustomSend = useCallback(() => {
    if (!customInput.trim()) return
    const current = pendingApprovals[0]
    if (!current) return
    ;(window as any).floatingBall?.respondApproval(current.id, customInput.trim())
    setPendingApprovals(prev => prev.slice(1))
    setCustomInput('')
    if (pendingApprovals.length <= 1) { setShowPopup(false); (window as any).floatingBall?.resize(false) }
  }, [pendingApprovals, customInput])

  const handleDismissToMain = useCallback(() => {
    const current = pendingApprovals[0]
    if (!current) return
    ;(window as any).floatingBall?.dismissToMain(current.id)
    setPendingApprovals(prev => prev.slice(1))
    if (pendingApprovals.length <= 1) { setShowPopup(false); (window as any).floatingBall?.resize(false) }
  }, [pendingApprovals])

  const waterColor = getWaterColor(waterStatus)
  const glowColor = getGlowColor(glowStatus)
  const badgeCount = pendingApprovals.length
  const currentApproval = pendingApprovals[0]

  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' }}>
      {/* ── 审批面板（球左侧）── */}
      {showPopup && currentApproval && (
        <div style={{
          width: 260,
          marginRight: 8,
          background: '#000',
          borderRadius: 16,
          padding: '10px 12px',
          boxShadow: '0 4px 16px rgba(0,0,0,0.7)',
        }}>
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
        style={{ width: 64, height: 64, cursor: 'pointer', userSelect: 'none', position: 'relative', ['WebkitAppRegion' as any]: 'drag' }}
        onClick={handleClick}
        title={activeState ? `${waterLevel.toFixed(0)}% context` : 'No session'}
      >
        <svg ref={svgRef} width="64" height="64" viewBox="0 0 64 64" style={{ transition: 'transform 0.1s', position: 'relative', zIndex: 1 }}>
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

        {/* 红色数字 badge */}
        {badgeCount > 0 && (
          <div onClick={handleBadgeClick} style={{
            position: 'absolute', top: 2, right: 2, zIndex: 10,
            minWidth: 16, height: 16, borderRadius: 8,
            backgroundColor: '#ef4444', color: 'white',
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

// 复杂审批判断：toolInput 中任意字符串 > 80 字符或包含换行
function isComplexApproval(approval: ApprovalRequest): boolean {
  const input = approval.toolInput
  if (typeof input === 'string') return input.length > 80 || input.includes('\n')
  if (!input || typeof input !== 'object') return false
  for (const val of Object.values(input)) {
    if (typeof val === 'string' && (val.length > 80 || val.includes('\n'))) return true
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

function getGlowColor(status: 'idle' | 'working' | 'approval'): string {
  switch (status) {
    case 'working': return '#d97756'   // 螃蟹原色
    case 'approval': return '#c4583a'  // 加深螃蟹色
    default: return '#e8825a'
  }
}
