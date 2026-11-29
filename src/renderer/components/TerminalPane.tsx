import React, { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { trackTerminalComposition } from '../utils/terminalComposition'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { ImageAddon } from '@xterm/addon-image'
import { SearchAddon } from '@xterm/addon-search'
import { SerializeAddon } from '@xterm/addon-serialize'
import type { PaneInfo } from '../App'
import { useTheme } from '../App'
import { themes } from '../utils/themeConfig'
import { BlockParser, Block } from '../utils/promptDetector'
import BlockOverlay from './BlockOverlay'
import SearchBar from './SearchBar'
import TabCompletion from './TabCompletion'
import { completionEngine } from '../utils/completionEngine'
import { detectAgent, detectCodexApproval } from '../utils/agentDetect'
import { TriggerEngine, type TriggerHit } from '../utils/triggerEngine'
import { debug } from '../utils/debug'
import { decodeTtmuxOsc, TTMUX_OSC_CODE, TTMUX_OSC_PREFIX } from '../utils/ttmuxOsc'


// ─── 从 xterm 当前行读取"光标前的当前输入"（prompt 之后的部分）───
function readCurrentInput(term: Terminal): string {
  try {
    const buf = term.buffer.active
    const cursorY = buf.cursorY + buf.viewportY
    const cursorX = buf.cursorX
    const line = buf.getLine(cursorY)
    if (!line) return ''
    // 取从行首到光标位置的内容
    const text = line.translateToString(true, 0, cursorX)
    if (!text) return ''

    // 尝试匹配各种 prompt 格式：
    //   PowerShell: "PS C:\path> input"
    //   CMD:        "C:\path>input"
    //   Bash:       "user@host:path$ input"
    //   Generic:    "$ input" / "# input" / "❯ input"
    // 策略：从右往左找最后一个 prompt 字符（>、$、#、❯、›），取其后的内容
    // 注意要跳过路径中的 > （Windows 路径不含 >，但 prompt 字符可能在路径中重复，简单处理）
    const promptChars = ['>', '$', '#', '❯', '›']
    let bestIdx = -1
    for (const c of promptChars) {
      const idx = text.lastIndexOf(c)
      if (idx > bestIdx) bestIdx = idx
    }
    if (bestIdx < 0) return ''
    // prompt 字符后面可能有空格，去掉前导空格
    const after = text.slice(bestIdx + 1).replace(/^\s+/, '')
    return after
  } catch {
    return ''
  }
}

interface Props {
  pane: PaneInfo
  onNotification?: (title: string, body: string, agent?: string) => void
  onUrlDetected?: (url: string, reason: 'localhost' | 'oauth' | 'other') => void
}

// 模块级缓存：paneId → 序列化的终端内容（用于 unmount/remount 时恢复）
const terminalBufferCache = new Map<number, string>()

export default function TerminalPane({ pane, onNotification, onUrlDetected }: Props) {
  const { theme: currentTheme } = useTheme()
  const termRef = useRef<HTMLDivElement>(null)
  const xtermRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const ptyIdRef = useRef<number | null>(null)
  const ptyDataUnsubRef = useRef<(() => void) | null>(null)
  const [blocks, setBlocks] = useState<Block[]>([])
  const blockParserRef = useRef<BlockParser>(new BlockParser((b) => setBlocks(b)))
  // T2：Block 视图开关（此前写死 visible={false}，功能等于不存在）
  const [showBlocks, setShowBlocks] = useState(false)
  // T1：搜索面板开关 + addon 引用（addon 原本是 useEffect 内局部变量，外部拿不到）
  const [showSearch, setShowSearch] = useState(false)
  const searchAddonRef = useRef<SearchAddon | null>(null)
  // V6-1：Trigger 引擎 —— 输出正则匹配 → 桌宠事件 / 通知
  const triggerEngineRef = useRef<TriggerEngine | null>(null)
  // V6-2：磁盘缓冲只回放一次，避免 remount 时重复写入历史
  const restoredFromDiskRef = useRef(false)
  if (!triggerEngineRef.current) {
    triggerEngineRef.current = new TriggerEngine((hit: TriggerHit) => {
      debug('Trigger', hit.ruleId, hit.matched)
      // 上报给主进程：error/done 进桌宠事件队列，notify 只发系统通知
      try {
        ;(window as any).ttmux?.reportTrigger?.({
          paneId: pane.id,
          action: hit.action,
          ruleName: hit.ruleName,
          line: hit.line,
        })
      } catch {}
      // 服务就绪这类信息用系统通知即可，不惊动桌宠
      if (hit.action === 'notify') {
        onNotification?.(hit.ruleName, hit.line)
      }
      // V6-4：错误也点亮 pane 通知环 + 侧栏未读，便于 Ctrl+Shift+N 跳过去
      if (hit.action === 'error') {
        onNotification?.(hit.ruleName, hit.line)
      }
    })
  }
  const [completionSuggestion, setCompletionSuggestion] = useState<string | null>(null)
  const [currentInput, setCurrentInput] = useState<string>('')
  // ref 镜像，供 keydown 闭包内同步读取最新值
  const completionSuggestionRef = useRef<string | null>(null)
  const currentInputRef = useRef<string>('')
  const cycleIndexRef = useRef<number>(0)
  const lastInputForCycleRef = useRef<string>('')

  /**
   * 同步更新 ref + state。
   *
   * 修复「按 Tab 补全后立刻回车无法执行」：
   * 原实现用 useEffect 把 state 镜像到 ref，而 useEffect 在浏览器绘制后才跑。
   * 键盘事件处理器是同步执行的，用户在「suggestion 已算出但 effect 未执行」
   * 这段窗口里按 Tab 时，completionSuggestionRef.current 还是 null，
   * Tab 分支条件不成立 → return true 把 Tab 透传给 shell，
   * 于是 ghost text 仍挂着、补全没被接受，回车自然只是执行了半截命令。
   * 直接在 setter 里同步写 ref，消除这段窗口。
   */
  const updateSuggestionState = (value: string | null) => {
    completionSuggestionRef.current = value
    setCompletionSuggestion(value)
  }
  const updateCurrentInputState = (value: string) => {
    currentInputRef.current = value
    setCurrentInput(value)
  }

  useEffect(() => {
    if (!termRef.current) return

    const term = new Terminal({
      fontFamily: '"Cascadia Code", "Sarasa Mono SC", "NSimSun", Consolas, monospace',
      fontSize: 14,
      lineHeight: 1.2,
      cursorBlink: true,
      cursorStyle: 'block',
      // 对比度兜底：程序可能输出调色板之外的 24 位真彩色（PSReadLine、eza、bat 都会），
      // 那些色值往往是按深色背景挑的，落在白底上会糊掉。
      // xterm 会自动调整前景色直到达到该对比度，比逐个改调色板更彻底。
      minimumContrastRatio: 4.5,   // WCAG AA 级正文标准
      theme: {
        background: themes[currentTheme].xterm.background,
        foreground: themes[currentTheme].xterm.foreground,
        cursor: themes[currentTheme].xterm.cursor,
        cursorAccent: themes[currentTheme].xterm.cursorAccent,
        selectionBackground: themes[currentTheme].xterm.selectionBackground,
        selectionForeground: themes[currentTheme].xterm.foreground,
        black: themes[currentTheme].xterm.black,
        red: themes[currentTheme].xterm.red,
        green: themes[currentTheme].xterm.green,
        yellow: themes[currentTheme].xterm.yellow,
        blue: themes[currentTheme].xterm.blue,
        magenta: themes[currentTheme].xterm.magenta,
        cyan: themes[currentTheme].xterm.cyan,
        white: themes[currentTheme].xterm.white,
        brightBlack: themes[currentTheme].xterm.brightBlack,
        brightRed: themes[currentTheme].xterm.brightRed,
        brightGreen: themes[currentTheme].xterm.brightGreen,
        brightYellow: themes[currentTheme].xterm.brightYellow,
        brightBlue: themes[currentTheme].xterm.brightBlue,
        brightMagenta: themes[currentTheme].xterm.brightMagenta,
        brightCyan: themes[currentTheme].xterm.brightCyan,
        brightWhite: themes[currentTheme].xterm.brightWhite,
      },
      allowProposedApi: true,
    })

    const fitAddon = new FitAddon()
    const unicode11 = new Unicode11Addon()
    const webLinks = new WebLinksAddon((_event, url) => {
      // 用户点击终端中的链接 → 通知 App 打开浏览器 pane
      if (onUrlDetected) {
        const reason = /localhost|127\.0\.0\.1/i.test(url) ? 'localhost' : 'other'
        onUrlDetected(url, reason)
      }
    })
    const imageAddon = new ImageAddon()
    const searchAddon = new SearchAddon()
    const serializeAddon = new SerializeAddon()
    searchAddonRef.current = searchAddon   // T1：暴露给渲染层的搜索栏使用

    term.loadAddon(fitAddon)
    term.loadAddon(unicode11)
    term.loadAddon(webLinks)
    term.loadAddon(imageAddon)
    term.loadAddon(searchAddon)
    term.loadAddon(serializeAddon)
    term.unicode.activeVersion = '11'

    // xterm 的尺寸回调可能晚于 React 卸载到达；统一用生命周期标记拦截过期回调。
    let disposed = false
    let terminalOpened = false
    let composition: ReturnType<typeof trackTerminalComposition> | undefined
    let openObserver: ResizeObserver | null = null
    let fitTimer: ReturnType<typeof setTimeout> | null = null
    let initCmdTimer: ReturnType<typeof setTimeout> | null = null

    const fitIfReady = () => {
      if (disposed || !terminalOpened) return
      try { fitAddon.fit() } catch {}
    }

    const openTerminal = (el: HTMLDivElement) => {
      if (disposed || terminalOpened || !el.isConnected) return
      try {
        term.open(el)
        terminalOpened = true
        postOpen()
      } catch {}
    }

    // 等待容器有实际尺寸再 open（非活跃 workspace 用 display:none，尺寸为 0）
    const openWhenReady = () => {
      if (disposed || terminalOpened) return
      const el = termRef.current
      if (!el) return
      if (el.offsetWidth > 0 && el.offsetHeight > 0) {
        openTerminal(el)
      } else {
        // 容器不可见，等待切换到该 workspace 时 display 变为 flex → 有尺寸
        openObserver?.disconnect()
        openObserver = new ResizeObserver((entries) => {
          if (disposed || terminalOpened) return
          for (const entry of entries) {
            if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
              openObserver?.disconnect()
              openObserver = null
              openTerminal(el)
              break
            }
          }
        })
        openObserver.observe(el)
      }
    }

    function postOpen() {
    if (disposed || !terminalOpened) return
    if (term.textarea) composition = trackTerminalComposition(term.textarea)
    term.attachCustomKeyEventHandler((e) => {
      // 不调用 preventDefault，保留 Enter 提交拼音和空格选字的输入法行为。
      if (composition?.active(e)) return false
      if (e.type !== 'keydown') return true

      // Ctrl+V 智能粘贴
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'v') {
        handleSmartPaste(term)
        return false
      }

      // Ctrl+X — 剪切：有选区时复制到剪贴板 + 发送对应数量的 Backspace 删除
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'x') {
        const sel = term.getSelection()
        if (sel && sel.length > 0) {
          // 复制到剪贴板
          navigator.clipboard.writeText(sel).catch(() => {})
          // 向 PTY 发送 N 个 0x7f (Backspace) 删除选中字符
          const ptyId = (term as any).__ptyId
          if (ptyId != null) {
            const charCount = Array.from(sel).length  // 用 Array.from 正确处理多字节字符
            const backspaces = '\x7f'.repeat(charCount)
            window.ttmux.pty.write(ptyId, backspaces)
          }
          term.clearSelection()
          return false
        }
        // 无选区 → 让 Ctrl+X 传给 PTY（Claude Code 可能用它做别的）
        return true
      }

      // Ctrl+C — 有选区时复制；无选区时正常发送 Ctrl+C 中断
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'c') {
        const sel = term.getSelection()
        if (sel && sel.length > 0) {
          navigator.clipboard.writeText(sel).catch(() => {})
          term.clearSelection()
          return false
        }
        return true
      }

      // Backspace / Delete — 有选区时删除选区（发送对应数量的 Backspace）
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.altKey) {
        const sel = term.getSelection()
        if (sel && sel.length > 0) {
          const ptyId = (term as any).__ptyId
          if (ptyId != null) {
            const charCount = Array.from(sel).length
            const backspaces = '\x7f'.repeat(charCount)
            window.ttmux.pty.write(ptyId, backspaces)
          }
          term.clearSelection()
          return false
        }
        return true
      }

      // Ctrl+Shift+? 全局快捷键 — 让其冒泡到 useHotkeys 处理
      if (e.ctrlKey && e.shiftKey) {
        const k = e.key.toLowerCase()
        // 'n' = V6-4 跳转未读 pane；其余为面板/工作区快捷键
        if (['t', 'd', 'e', 'b', 'i', 'w', 'f', 'g', 'p', 'k', 'n'].includes(k)) {
          return false
        }
      }

      // Ctrl+Shift+P / Ctrl+, 也由 App 层处理
      if (e.ctrlKey && e.key === ',') return false

      // 仅在 keydown 阶段处理（xterm 同时回调 keydown 和 keyup）
      if (e.type !== 'keydown') return true

      // T1：Ctrl+F 打开终端内搜索。
      // 在 xterm 的 keyEventHandler 里处理而非 window 级 useHotkeys —— 后者是
      // capture + preventDefault，会连带拦掉其他面板输入框的 Ctrl+F。
      // 注意：返回 false 时 xterm 不会帮我们 preventDefault（它直接 return），
      // 所以浏览器自带的默认行为（查找栏、焦点切换等）必须自己拦。
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setShowSearch(true)
        return false
      }

      // T2：Ctrl+Shift+O 切换 Block 视图（Output blocks，命令/输出分块列表）
      // 注意不能用 Ctrl+Shift+B —— App.tsx:461 已占用为切换侧栏
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        setShowBlocks(v => !v)
        return false
      }

      // Shift+Tab：循环切换候选（不接受）
      // 同样要自己 preventDefault —— Shift+Tab 是浏览器的反向焦点切换键，
      // 不拦住就会把焦点移到上一个可聚焦元素，终端失焦。
      if (e.key === 'Tab' && e.shiftKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        e.stopPropagation()
        debug('TabComp', 'Shift+Tab pressed, current input:', currentInputRef.current)
        const curInput = currentInputRef.current
        if (curInput) {
          cycleIndexRef.current += 1
          const next = completionEngine.getBestSuggestion(curInput, cycleIndexRef.current)
          debug('TabComp', 'Cycle to index', cycleIndexRef.current, '->', next)
          updateSuggestionState(next && next !== curInput ? next : null)
          return false
        }
        return false  // 即使没输入也吃掉 Shift+Tab，避免发送 ESC[Z
      }

      // Tab 补全：有 suggestion 时接受补全
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        const sug = completionSuggestionRef.current
        const curInput = currentInputRef.current
        debug('TabComp', 'Tab pressed, sug:', sug, 'input:', curInput)
        if (sug && curInput && sug.length > curInput.length && sug.toLowerCase().startsWith(curInput.toLowerCase())) {
          // 关键：必须自己 preventDefault。
          //
          // xterm 的 _keyDown 第一行就是
          //   if (customKeyEventHandler(e) === false) return false
          // 它直接 return，内部的 cancel(e, true) —— 也就是 preventDefault ——
          // 根本不会执行。而 Tab 是浏览器的焦点切换键，默认行为会把焦点移到
          // 下一个可聚焦元素上：终端失焦 → 光标变空心描边 → 后续 Enter 收不到，
          // 必须用鼠标点一下才能恢复。
          // 之前试过在 rAF 里补 focus()，那是治标，且时序未必赶在焦点转移之后。
          e.preventDefault()
          e.stopPropagation()

          const suffix = sug.slice(curInput.length)
          const ptyId = (term as any).__ptyId
          if (ptyId != null) {
            window.ttmux.pty.write(ptyId, suffix)
          }
          updateSuggestionState(null)
          // 同步把 input 推进到补全后的完整命令。
          // 否则 PTY 回显要 30ms 才回来，这期间 currentInputRef 仍是补全前的值，
          // 紧接着的第二次 Tab 会拿过期 input 重复算出同一个 suffix、重复写入。
          updateCurrentInputState(sug)
          lastInputForCycleRef.current = sug
          cycleIndexRef.current = 0
          // 兜底：若焦点仍被移走（某些输入法/无障碍场景），下一帧抢回来
          requestAnimationFrame(() => {
            try { if (!term.element?.contains(document.activeElement)) term.focus() } catch {}
          })
          return false
        }
        // 没有 suggestion，让 Tab 正常传递给 shell
        return true
      }

      // Enter — 把当前输入加入历史（不用 buffer，从 xterm 读取真实行）
      if (e.key === 'Enter') {
        const cmd = readCurrentInput(term)
        if (cmd && cmd.trim()) {
          completionEngine.addHistory(cmd.trim())
        }
        updateSuggestionState(null)
        updateCurrentInputState('')
        cycleIndexRef.current = 0
      }

      return true
    })

    xtermRef.current = term
    fitRef.current = fitAddon

    // V6-2：把本 pane 的序列化函数登记到全局表，供 App 定期落盘。
    // 用函数而非快照，保证落盘时拿到的是当下最新内容。
    const bufTable: Map<number, () => string> =
      (window as any).__ttmuxBuffers || ((window as any).__ttmuxBuffers = new Map())
    bufTable.set(pane.id, () => {
      try { return serializeAddon.serialize() } catch { return '' }
    })

    // 延迟 fit，等容器有尺寸后再创建 PTY
    fitTimer = setTimeout(() => {
      fitTimer = null
      if (disposed || !terminalOpened) return
      fitIfReady()
      initPty(term)
    }, 100)

    // 监听外部 reset-pty 事件（App.tsx Vault 恢复等场景触发）
    const handleResetPty = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail?.paneId !== pane.id || pane.remote) return
      resetPty(term, detail.cwd, detail.initCmd)
    }
    window.addEventListener('ttmux:reset-pty', handleResetPty)
    // cleanup 中需要移除
    ;(termRef.current as any).__resetPtyHandler = handleResetPty
    } // end postOpen

    openWhenReady()

    // OSC 通知检测 (OSC 9/99/777)
    term.parser.registerOscHandler(9, (data) => {
      onNotification?.('Terminal', data)
      return true
    })
    term.parser.registerOscHandler(99, (data) => {
      const semi = data.indexOf(';')
      const body = semi >= 0 ? data.slice(semi + 1) : data
      onNotification?.('Notification', body)
      return true
    })
    term.parser.registerOscHandler(TTMUX_OSC_CODE, (data) => {
      // 远端用量带内回传：服务器上的 ttmux-relay.py 经 Claude Code 的 hook terminalSequence
      // 发出 OSC 777，帧体以 ttmux;usage; 开头；其余 OSC 777 仍按桌面通知处理
      if (data.startsWith(TTMUX_OSC_PREFIX)) {
        const json = decodeTtmuxOsc(data)
        if (json) window.ttmux.claude.ingest(pane.id, json).catch(() => {})
        return true
      }
      const parts = data.split(';')
      if (parts.length >= 3) {
        onNotification?.(parts[1], parts[2])
      }
      return true
    })

    function initPty(t: Terminal, cwd?: string, initCmd?: string) {
      if (disposed || !terminalOpened) return
      const { cols, rows } = t
      const effectiveCwd = cwd || pane.cwd || undefined

      if (!window.ttmux?.pty) {
        t.write('\r\n\x1b[31m[ERROR] window.ttmux.pty is not available.\x1b[0m\r\n')
        return
      }

      // 如果 pane 已有 PTY（remount 场景），重连而非新建
      const existingPtyId = pane.ptyId
      if (existingPtyId != null) {
        debug('TerminalPane', `reattach paneId=${pane.id} ptyId=${existingPtyId}`)
        ptyIdRef.current = existingPtyId
        ;(t as any).__ptyId = existingPtyId

        // 恢复缓存的终端内容
        const cached = terminalBufferCache.get(pane.id)
        if (cached) {
          t.write(cached)
          terminalBufferCache.delete(pane.id)
        }

        // 重新订阅 PTY 数据
        ptyDataUnsubRef.current = window.ttmux.pty.onData((ptyId, data) => {
          if (ptyId === existingPtyId) {
            t.write(data)
            // T2：喂给 BlockParser 做命令/输出分块
            try { blockParserRef.current.processData(data) } catch {}
            // V6-1：喂给 Trigger 引擎做错误/完成检测
            try { triggerEngineRef.current?.processData(data) } catch {}
          }
        })
        t.onData((data) => { window.ttmux.pty.write(existingPtyId, data) })
        t.onResize(({ cols, rows }) => { window.ttmux.pty.resize(existingPtyId, cols, rows) })

        // resize 到当前尺寸
        window.ttmux.pty.resize(existingPtyId, cols, rows)
        return
      }

      debug('TerminalPane', `initPty cols=${cols} rows=${rows} cwd=${effectiveCwd || '(default)'}`)
      window.ttmux.pty.create({ cols, rows, cwd: effectiveCwd, remote:pane.remote, ticket:pane.launchTicket }).then(({ id }) => {
        if (disposed) {
          try { window.ttmux.pty.kill(id) } catch {}
          return
        }
        ptyIdRef.current = id
        pane.ptyId = id
        ;(t as any).__ptyId = id

        // V6-2：新建 PTY 前先回放上次运行留下的滚动缓冲（跨重启恢复历史输出）。
        // 只在首次挂载时做 —— remount 走上面的 terminalBufferCache 分支。
        if (pane.bufferKey && !restoredFromDiskRef.current) {
          restoredFromDiskRef.current = true
          window.ttmux.session?.loadBuffer?.(pane.bufferKey).then((saved: string | null) => {
            if (disposed || !saved) return
            // 加一条分隔提示，避免用户把历史输出误认为本次会话的实时内容
            t.write(saved)
            t.write('\r\n\x1b[2m──── 以上为上次会话的历史输出 ────\x1b[0m\r\n')
          }).catch(() => {})
        }

        // 广播 PTY 就绪事件（供 App.tsx 等外部逻辑监听）
        window.dispatchEvent(new CustomEvent('ttmux:pty-ready', { detail: { paneId: pane.id, ptyId: id } }))

        // onData 通过 ptyId 过滤，kill 旧 PTY 后旧 id 不会再有数据
        ptyDataUnsubRef.current = window.ttmux.pty.onData((ptyId, data) => {
          if (ptyId === id) {
            t.write(data)
            // T2：喂给 BlockParser 做命令/输出分块（Ctrl+Shift+O 查看）
            try { blockParserRef.current.processData(data) } catch {}
            // V6-1：喂给 Trigger 引擎做错误/完成检测
            try { triggerEngineRef.current?.processData(data) } catch {}
            const agent = detectAgent(data)
            if (agent) {
              onNotification?.(`${agent} is waiting`, 'Agent needs your input', agent)
              // 非 Claude 的 agent 等待输入时，也通知悬浮球（Claude 有自己的 hook 机制）
              if (agent !== 'Claude Code') {
                window.ttmux?.notify?.agentNeedsAttention({
                  agent,
                  tool: 'Waiting for Input',
                  message: `${agent} needs your input`,
                })
              }
            }
            // Codex 权限请求检测 → 通知悬浮球
            const codexApproval = detectCodexApproval(data)
            if (codexApproval) {
              window.ttmux?.notify?.agentNeedsAttention({
                agent: 'Codex',
                tool: 'Permission Request',
                message: codexApproval,
              })
            }
          }
        })

        t.onData((data) => {
          window.ttmux.pty.write(id, data)
        })

        t.onResize(({ cols, rows }) => {
          window.ttmux.pty.resize(id, cols, rows)
        })

        // PTY 就绪后注入启动命令
        if (initCmd) {
          initCmdTimer = setTimeout(() => {
            initCmdTimer = null
            if (disposed) return
            window.ttmux.pty.write(id, `${initCmd}\r`)
          }, 150)
        }
      }).catch((err: any) => {
        if (disposed) return
        t.write(`\r\n\x1b[31m[ERROR] PTY creation failed: ${err.message}\x1b[0m\r\n`)
        if (pane.remote) window.dispatchEvent(new CustomEvent('ttmux:remote-start-failed', {
          detail: { paneId: pane.id, attempt: pane.remoteAttempt ?? 0, reason: err.message || '无法打开远端终端' },
        }))
      })
    }

    // resetPty：销毁旧 PTY → 清屏 → 创建新 PTY（带可选 cwd 和启动命令）
    function resetPty(t: Terminal, cwd?: string, initCmd?: string) {
      if (disposed || !terminalOpened) return
      debug('TerminalPane', `resetPty paneId=${pane.id} cwd=${cwd || '(same)'} initCmd=${initCmd || '(none)'}`)
      // 1. 杀旧 PTY
      const oldPtyId = ptyIdRef.current
      if (oldPtyId !== null) {
        try { window.ttmux.pty.kill(oldPtyId) } catch {}
        ptyIdRef.current = null
        pane.ptyId = null
        ;(t as any).__ptyId = null
      }
      // 2. 重置 xterm 屏幕
      t.reset()
      // 3. 更新 pane cwd
      if (cwd) pane.cwd = cwd
      // 4. 创建新 PTY
      initPty(t, cwd, initCmd)
    }

    // resize observer
    const resizeObserver = new ResizeObserver((entries) => {
      if (disposed || !terminalOpened) return
      for (const entry of entries) {
        if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
          fitIfReady()
        }
      }
    })
    resizeObserver.observe(termRef.current)

    // 文件拖拽到终端 → 插入路径
    const dragOverHandler = (e: DragEvent) => { e.preventDefault(); e.stopPropagation() }
    const dropHandler = async (e: DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const ptyId = ptyIdRef.current
      if (ptyId === null) return

      // 1. 优先：来自文件树的内部拖拽（text/plain 携带路径）
      const internalPath = e.dataTransfer?.getData('application/x-ttmux-path')
                         || e.dataTransfer?.getData('text/plain')
      if (internalPath && /^[A-Za-z]:|^\//i.test(internalPath)) {
        // 转为相对路径（相对终端 CWD）
        const cwd = pane.cwd || ''
        let displayPath = internalPath
        if (cwd && internalPath.toLowerCase().startsWith(cwd.toLowerCase())) {
          displayPath = internalPath.slice(cwd.length).replace(/^[\\/]/, '')
        }
        const text = displayPath.includes(' ') ? `"${displayPath}"` : displayPath
        window.ttmux.pty.write(ptyId, text)
        return
      }

      // 2. 来自外部资源管理器的文件拖拽（dataTransfer.files）
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        const cwd = pane.cwd || ''
        const paths = Array.from(e.dataTransfer.files, file => window.ttmux.paste.pathForFile(file)).filter(Boolean)
        if (paths.length > 0) {
          // 在 CWD 内的文件用相对路径，否则用完整路径
          const displayPaths = paths.map(p => {
            if (cwd && p.toLowerCase().startsWith(cwd.toLowerCase())) {
              return p.slice(cwd.length).replace(/^[\\/]/, '')
            }
            return p
          })
          const text = displayPaths.map(p => p.includes(' ') ? `"${p}"` : p).join(' ')
          window.ttmux.pty.write(ptyId, text)
        }
      }
    }

    // 右键菜单 — 粘贴/复制
    const contextMenuHandler = async (e: MouseEvent) => {
      e.preventDefault()
      // 如果有选中文字，复制；否则粘贴
      const selection = term.getSelection()
      if (selection) {
        // 复制
        try {
          await navigator.clipboard.writeText(selection)
          term.clearSelection()
        } catch {}
      } else {
        // 粘贴（智能粘贴）
        handleSmartPaste(term)
      }
    }
    termRef.current.addEventListener('contextmenu', contextMenuHandler)
    termRef.current.addEventListener('dragover', dragOverHandler)
    termRef.current.addEventListener('drop', dropHandler)

    return () => {
      disposed = true
      composition?.dispose()
      openObserver?.disconnect()
      openObserver = null
      resizeObserver.disconnect()
      if (fitTimer) clearTimeout(fitTimer)
      if (initCmdTimer) clearTimeout(initCmdTimer)
      ptyDataUnsubRef.current?.()
      termRef.current?.removeEventListener('dragover', dragOverHandler)
      termRef.current?.removeEventListener('drop', dropHandler)
      termRef.current?.removeEventListener('contextmenu', contextMenuHandler)
      const resetHandler = (termRef.current as any)?.__resetPtyHandler
      if (resetHandler) window.removeEventListener('ttmux:reset-pty', resetHandler)
      // 不杀 PTY — 保存终端内容供 remount 恢复（split 树变化会触发 unmount/remount）
      if (ptyIdRef.current !== null) {
        try {
          const content = serializeAddon.serialize()
          if (content) terminalBufferCache.set(pane.id, content)
          // V6-2：同时落盘一次，保证「关 pane / 关应用」不丢历史
          if (content && pane.bufferKey) {
            window.ttmux.session?.saveBuffer?.(pane.bufferKey, content)
          }
        } catch {}
      }
      // V6-2：摘掉全局登记，防止 App 的定时器持有已销毁终端的引用
      try {
        const tbl = (window as any).__ttmuxBuffers as Map<number, () => string> | undefined
        tbl?.delete(pane.id)
      } catch {}
      // xterm.js 5.5.0 的 Viewport 会在 open 后排队一次延迟同步；让它先完成再销毁渲染服务。
      setTimeout(() => term.dispose(), 0)
    }
  }, [])

  // ─── T3：让设置面板里的字体/字号/行高/光标真正生效 ───
  // 原实现把这些值写死在 Terminal 构造参数里（fontFamily: '"Cascadia Code"...'），
  // SettingsPanel 存了配置但终端从不读取，用户改完等于没改。
  useEffect(() => {
    const applyConfig = (cfg: any) => {
      const term = xtermRef.current
      if (!term || !cfg) return
      let changed = false
      if (cfg.fontFamily && cfg.fontFamily !== term.options.fontFamily) {
        term.options.fontFamily = cfg.fontFamily; changed = true
      }
      if (cfg.fontSize && cfg.fontSize !== term.options.fontSize) {
        term.options.fontSize = cfg.fontSize; changed = true
      }
      if (cfg.lineHeight && cfg.lineHeight !== term.options.lineHeight) {
        term.options.lineHeight = cfg.lineHeight; changed = true
      }
      if (cfg.cursorStyle && cfg.cursorStyle !== term.options.cursorStyle) {
        term.options.cursorStyle = cfg.cursorStyle
      }
      // 字体度量变化会改变 cols/rows，必须重新 fit 并把新尺寸同步给 PTY，
      // 否则终端换行位置与实际不符（表现为输出错行）
      if (changed) {
        try {
          fitRef.current?.fit()
          const ptyId = ptyIdRef.current
          if (ptyId != null) {
            window.ttmux.pty.resize(ptyId, term.cols, term.rows)
          }
        } catch {}
      }
    }

    // 首次挂载：异步读配置后应用（Terminal 在同步 effect 中构造，不能 await）
    let cancelled = false
    window.ttmux?.config?.load?.()
      .then((cfg: any) => { if (!cancelled) applyConfig(cfg) })
      .catch(() => {})

    // 设置面板保存后广播（SettingsPanel.tsx:73）
    const onConfigUpdated = (e: Event) => applyConfig((e as CustomEvent).detail)
    window.addEventListener('ttmux:config-updated', onConfigUpdated)
    return () => {
      cancelled = true
      window.removeEventListener('ttmux:config-updated', onConfigUpdated)
    }
  }, [])

  // 主题变化时动态更新 xterm 配色
  useEffect(() => {
    const term = xtermRef.current
    if (!term) return
    const xt = themes[currentTheme].xterm
    term.options.theme = {
      background: xt.background,
      foreground: xt.foreground,
      cursor: xt.cursor,
      cursorAccent: xt.cursorAccent,
      selectionBackground: xt.selectionBackground,
      black: xt.black,
      red: xt.red,
      green: xt.green,
      yellow: xt.yellow,
      blue: xt.blue,
      magenta: xt.magenta,
      cyan: xt.cyan,
      white: xt.white,
      brightBlack: xt.brightBlack,
      brightRed: xt.brightRed,
      brightGreen: xt.brightGreen,
      brightYellow: xt.brightYellow,
      brightBlue: xt.brightBlue,
      brightMagenta: xt.brightMagenta,
      brightCyan: xt.brightCyan,
      brightWhite: xt.brightWhite,
    }
  }, [currentTheme])

  // 启动时加载 PATH 命令列表
  useEffect(() => {
    completionEngine.loadCommands()
  }, [])

  // 监听 xterm 光标移动 → 读取当前输入 → 更新补全建议
  // 用 onCursorMove 比拦截 keydown 更可靠（覆盖方向键、PSReadLine 自动补全、复制粘贴等所有场景）
  // 用 setInterval 轮询挂载，等待 xterm 创建完成
  useEffect(() => {
    let disposer: any = null
    let timer: any = null
    const tryMount = () => {
      const term = xtermRef.current
      if (!term) return false
      const updateSuggestion = () => {
        try {
          const input = readCurrentInput(term)
          updateCurrentInputState(input)
          if (!input || input.length < 1) {
            updateSuggestionState(null)
            cycleIndexRef.current = 0
            lastInputForCycleRef.current = ''
            return
          }
          // 输入变化时重置 cycle index
          if (input !== lastInputForCycleRef.current) {
            cycleIndexRef.current = 0
            lastInputForCycleRef.current = input
          }
          const s = completionEngine.getBestSuggestion(input, cycleIndexRef.current)
          updateSuggestionState(s && s !== input ? s : null)
        } catch {}
      }
      const debounced = () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(updateSuggestion, 30)
      }
      disposer = term.onCursorMove(debounced)
      return true
    }
    if (!tryMount()) {
      const interval = setInterval(() => {
        if (tryMount()) clearInterval(interval)
      }, 100)
      return () => {
        clearInterval(interval)
        if (timer) clearTimeout(timer)
        try { disposer?.dispose() } catch {}
      }
    }
    return () => {
      if (timer) clearTimeout(timer)
      try { disposer?.dispose() } catch {}
    }
  }, [])

  return (
    <div className="w-full h-full relative" style={{ minHeight: '100px' }}>
      <div ref={termRef} className="w-full h-full" />
      {/* T2：Block 视图（Ctrl+Shift+O 切换） */}
      <BlockOverlay
        blocks={blocks}
        visible={showBlocks}
        onClose={() => { setShowBlocks(false); xtermRef.current?.focus() }}
      />
      {/* T1：终端内搜索（Ctrl+F 唤起）。SearchBar 已自带输入/聚焦/Esc，此处只接线 */}
      {showSearch && (
        <SearchBar
          onSearch={(query, direction) => {
            const addon = searchAddonRef.current
            if (!addon || !query) return
            const opts = { decorations: {
              matchBackground: '#ffcc0055',
              activeMatchBackground: '#ff9900aa',
              // 这两项是 ISearchDecorationOptions 的必填字段（右侧概览标尺颜色）
              matchOverviewRuler: '#ffcc00',
              activeMatchColorOverviewRuler: '#ff9900',
            } }
            try {
              if (direction === 'next') addon.findNext(query, opts)
              else addon.findPrevious(query, opts)
            } catch {}
          }}
          onClose={() => {
            setShowSearch(false)
            try { searchAddonRef.current?.clearDecorations() } catch {}
            xtermRef.current?.focus()
          }}
        />
      )}
      <TabCompletion
        suggestion={completionSuggestion}
        input={currentInput}
        visible={!!completionSuggestion}
      />
    </div>
  )
}

// placeholder ↔ path 映射（占位符回查路径）
const placeholderMap = new Map<string, string>()

export function resolveImagePlaceholder(text: string): string {
  // 把 [img#N] 替换为真实路径
  return text.replace(/\[img#\d+\]/g, (match) => {
    const path = placeholderMap.get(match)
    return path ? path : match
  })
}

// 智能粘贴处理
async function handleSmartPaste(term: Terminal) {
  try {
    // 1. 先检查剪贴板是否有图片（截图）
    if (window.ttmux?.paste) {
      const result = await window.ttmux.paste.image()
      if (result && typeof result === 'object' && result.placeholder) {
        // 截图：插入 [img#N] 占位符，记录映射
        placeholderMap.set(result.placeholder, result.path)
        const ptyId = (term as any).__ptyId
        if (ptyId != null) {
          window.ttmux.pty.write(ptyId, result.placeholder)
        } else {
          term.paste(result.placeholder)
        }
        debug('Paste', `Inserted ${result.placeholder} -> ${result.path}`)
        return
      }
    }

    // 2. 没有图片，读取普通文本粘贴
    const text = await navigator.clipboard.readText()
    if (text) {
      term.paste(text)
    }
  } catch (e) {
    try {
      const text = await navigator.clipboard.readText()
      if (text) term.paste(text)
    } catch {}
  }
}
