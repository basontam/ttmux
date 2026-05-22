import React, { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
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
import TabCompletion from './TabCompletion'
import { completionEngine } from '../utils/completionEngine'
import { detectAgent } from '../utils/agentDetect'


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
  const [blocks, setBlocks] = useState<Block[]>([])
  const blockParserRef = useRef<BlockParser>(new BlockParser((b) => setBlocks(b)))
  const [completionSuggestion, setCompletionSuggestion] = useState<string | null>(null)
  const [currentInput, setCurrentInput] = useState<string>('')
  // ref 镜像，供 keydown 闭包内同步读取最新值
  const completionSuggestionRef = useRef<string | null>(null)
  const currentInputRef = useRef<string>('')
  const cycleIndexRef = useRef<number>(0)
  const lastInputForCycleRef = useRef<string>('')
  useEffect(() => { completionSuggestionRef.current = completionSuggestion }, [completionSuggestion])
  useEffect(() => { currentInputRef.current = currentInput }, [currentInput])

  useEffect(() => {
    if (!termRef.current) return

    const term = new Terminal({
      fontFamily: '"Cascadia Code", "Sarasa Mono SC", "NSimSun", Consolas, monospace',
      fontSize: 14,
      lineHeight: 1.2,
      cursorBlink: true,
      cursorStyle: 'block',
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

    term.loadAddon(fitAddon)
    term.loadAddon(unicode11)
    term.loadAddon(webLinks)
    term.loadAddon(imageAddon)
    term.loadAddon(searchAddon)
    term.loadAddon(serializeAddon)
    term.unicode.activeVersion = '11'

    // 等待容器有实际尺寸再 open（非活跃 workspace 用 display:none，尺寸为 0）
    const openWhenReady = () => {
      const el = termRef.current
      if (!el) return
      if (el.offsetWidth > 0 && el.offsetHeight > 0) {
        term.open(el)
        try { term.loadAddon(new WebglAddon()) } catch {}
        postOpen()
      } else {
        // 容器不可见，等待切换到该 workspace 时 display 变为 flex → 有尺寸
        const ro = new ResizeObserver((entries) => {
          for (const entry of entries) {
            if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
              ro.disconnect()
              term.open(el)
              try { term.loadAddon(new WebglAddon()) } catch {}
              postOpen()
              break
            }
          }
        })
        ro.observe(el)
      }
    }

    function postOpen() {
    term.attachCustomKeyEventHandler((e) => {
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
        if (['t', 'd', 'e', 'b', 'i', 'w', 'f', 'g', 'p'].includes(k)) {
          return false
        }
      }

      // Ctrl+Shift+P / Ctrl+, 也由 App 层处理
      if (e.ctrlKey && e.key === ',') return false

      // 仅在 keydown 阶段处理（xterm 同时回调 keydown 和 keyup）
      if (e.type !== 'keydown') return true

      // Shift+Tab：循环切换候选（不接受）
      if (e.key === 'Tab' && e.shiftKey && !e.ctrlKey && !e.altKey) {
        console.log('[TabComp] Shift+Tab pressed, current input:', currentInputRef.current)
        const curInput = currentInputRef.current
        if (curInput) {
          cycleIndexRef.current += 1
          const next = completionEngine.getBestSuggestion(curInput, cycleIndexRef.current)
          console.log('[TabComp] Cycle to index', cycleIndexRef.current, '→', next)
          setCompletionSuggestion(next && next !== curInput ? next : null)
          return false
        }
        return false  // 即使没输入也吃掉 Shift+Tab，避免发送 ESC[Z
      }

      // Tab 补全：有 suggestion 时接受补全
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        const sug = completionSuggestionRef.current
        const curInput = currentInputRef.current
        console.log('[TabComp] Tab pressed, sug:', sug, 'input:', curInput)
        if (sug && curInput && sug.length > curInput.length && sug.toLowerCase().startsWith(curInput.toLowerCase())) {
          const suffix = sug.slice(curInput.length)
          const ptyId = (term as any).__ptyId
          if (ptyId != null) {
            window.ttmux.pty.write(ptyId, suffix)
          }
          setCompletionSuggestion(null)
          cycleIndexRef.current = 0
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
        setCompletionSuggestion(null)
        setCurrentInput('')
        cycleIndexRef.current = 0
      }

      return true

      return true
    })

    xtermRef.current = term
    fitRef.current = fitAddon

    // 延迟 fit，等容器有尺寸后再创建 PTY
    setTimeout(() => {
      fitAddon.fit()
      initPty(term)
    }, 100)

    // 监听外部 reset-pty 事件（App.tsx Vault 恢复等场景触发）
    const handleResetPty = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail?.paneId !== pane.id) return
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
    term.parser.registerOscHandler(777, (data) => {
      const parts = data.split(';')
      if (parts.length >= 3) {
        onNotification?.(parts[1], parts[2])
      }
      return true
    })

    function initPty(t: Terminal, cwd?: string, initCmd?: string) {
      const { cols, rows } = t
      const effectiveCwd = cwd || pane.cwd || undefined

      if (!window.ttmux?.pty) {
        t.write('\r\n\x1b[31m[ERROR] window.ttmux.pty is not available.\x1b[0m\r\n')
        return
      }

      // 如果 pane 已有 PTY（remount 场景），重连而非新建
      const existingPtyId = pane.ptyId
      if (existingPtyId != null) {
        console.log(`[TerminalPane] reattach paneId=${pane.id} ptyId=${existingPtyId}`)
        ptyIdRef.current = existingPtyId
        ;(t as any).__ptyId = existingPtyId

        // 恢复缓存的终端内容
        const cached = terminalBufferCache.get(pane.id)
        if (cached) {
          t.write(cached)
          terminalBufferCache.delete(pane.id)
        }

        // 重新订阅 PTY 数据
        window.ttmux.pty.onData((ptyId, data) => {
          if (ptyId === existingPtyId) t.write(data)
        })
        t.onData((data) => { window.ttmux.pty.write(existingPtyId, data) })
        t.onResize(({ cols, rows }) => { window.ttmux.pty.resize(existingPtyId, cols, rows) })

        // resize 到当前尺寸
        window.ttmux.pty.resize(existingPtyId, cols, rows)
        return
      }

      console.log(`[TerminalPane] initPty cols=${cols} rows=${rows} cwd=${effectiveCwd || '(default)'}`)
      window.ttmux.pty.create({ cols, rows, cwd: effectiveCwd }).then(({ id }) => {
        ptyIdRef.current = id
        pane.ptyId = id
        ;(t as any).__ptyId = id

        // 广播 PTY 就绪事件（供 App.tsx 等外部逻辑监听）
        window.dispatchEvent(new CustomEvent('ttmux:pty-ready', { detail: { paneId: pane.id, ptyId: id } }))

        // onData 通过 ptyId 过滤，kill 旧 PTY 后旧 id 不会再有数据
        window.ttmux.pty.onData((ptyId, data) => {
          if (ptyId === id) {
            t.write(data)
            const agent = detectAgent(data)
            if (agent) {
              onNotification?.(`${agent} is waiting`, 'Agent needs your input', agent)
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
          setTimeout(() => {
            window.ttmux.pty.write(id, `${initCmd}\r`)
          }, 150)
        }
      }).catch((err: any) => {
        t.write(`\r\n\x1b[31m[ERROR] PTY creation failed: ${err.message}\x1b[0m\r\n`)
      })
    }

    // resetPty：销毁旧 PTY → 清屏 → 创建新 PTY（带可选 cwd 和启动命令）
    function resetPty(t: Terminal, cwd?: string, initCmd?: string) {
      console.log(`[TerminalPane] resetPty paneId=${pane.id} cwd=${cwd || '(same)'} initCmd=${initCmd || '(none)'}`)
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
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
          fitAddon.fit()
        }
      }
    })
    ro.observe(termRef.current)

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
        const paths = Array.from(e.dataTransfer.files).map(f => f.path).filter(Boolean)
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
      ro.disconnect()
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
        } catch {}
      }
      term.dispose()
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
          setCurrentInput(input)
          if (!input || input.length < 1) {
            setCompletionSuggestion(null)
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
          setCompletionSuggestion(s && s !== input ? s : null)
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
      <BlockOverlay blocks={blocks} visible={false} />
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
      const result: any = await window.ttmux.paste.image()
      if (result && typeof result === 'object' && result.placeholder) {
        // 截图：插入 [img#N] 占位符，记录映射
        placeholderMap.set(result.placeholder, result.path)
        const ptyId = (term as any).__ptyId
        if (ptyId != null) {
          window.ttmux.pty.write(ptyId, result.placeholder)
        } else {
          term.paste(result.placeholder)
        }
        console.log(`[Paste] Inserted ${result.placeholder} → ${result.path}`)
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
