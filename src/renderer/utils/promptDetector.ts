// Prompt 检测器：识别各种 shell 的命令提示符模式，用于分割 Block

export interface PromptMatch {
  fullMatch: string
  cwd: string       // 提取到的工作目录
  shell: string     // 检测到的 shell 类型
  lineIndex: number // 在哪一行匹配到
}

// PowerShell prompt: "PS C:\Users\example-user>" or "PS C:\>" or "PS>"
const PS_PROMPT = /^PS\s+([A-Z]:\\[^>]*?)>\s*$/

// CMD prompt: "C:\Users\example-user>" or "D:\path>"
const CMD_PROMPT = /^([A-Z]:\\[^>]*?)>\s*$/

// Bash/Zsh: "user@host:~/path$" or "user@host ~/path $" or "~ $"
const BASH_PROMPT = /^(?:[\w-]+@[\w.-]+[:\s])?([~\/][^\$#]*?)[\$#]\s*$/

// Simple prompt: "$ " or "# " or "> "
const SIMPLE_PROMPT = /^[\$#>]\s*$/

// Oh-my-posh / Starship style: ends with ❯ or › or >
const FANCY_PROMPT = /[❯›>]\s*$/

const PATTERNS = [
  { regex: PS_PROMPT, shell: 'powershell' },
  { regex: CMD_PROMPT, shell: 'cmd' },
  { regex: BASH_PROMPT, shell: 'bash' },
  { regex: SIMPLE_PROMPT, shell: 'unknown' },
  { regex: FANCY_PROMPT, shell: 'fancy' },
]

export function detectPrompt(line: string): PromptMatch | null {
  const trimmed = line.replace(/\x1b\[[0-9;]*m/g, '').trim() // strip ANSI
  for (const { regex, shell } of PATTERNS) {
    const m = trimmed.match(regex)
    if (m) {
      return {
        fullMatch: trimmed,
        cwd: m[1] || '~',
        shell,
        lineIndex: 0,
      }
    }
  }
  return null
}

export interface Block {
  id: number
  command: string       // 用户输入的命令
  output: string        // 命令输出
  cwd: string           // 工作目录
  startTime: number     // 开始时间戳
  endTime?: number      // 结束时间戳
  shell: string
}

let blockIdCounter = 0

export class BlockParser {
  private blocks: Block[] = []
  private currentOutput: string[] = []
  private lastPromptCwd: string = '~'
  private lastPromptShell: string = 'unknown'
  private commandStartTime: number = Date.now()
  private waitingForCommand: boolean = true
  private currentCommand: string = ''
  private onBlocksChange?: (blocks: Block[]) => void

  constructor(onChange?: (blocks: Block[]) => void) {
    this.onBlocksChange = onChange
  }

  getBlocks(): Block[] {
    return this.blocks
  }

  // 处理 PTY 输出数据（逐行）
  processLine(line: string): void {
    const prompt = detectPrompt(line)

    if (prompt) {
      // 检测到新 prompt — 关闭上一个 block
      if (!this.waitingForCommand && this.currentCommand) {
        const block: Block = {
          id: blockIdCounter++,
          command: this.currentCommand,
          output: this.currentOutput.join('\n'),
          cwd: this.lastPromptCwd,
          startTime: this.commandStartTime,
          endTime: Date.now(),
          shell: this.lastPromptShell,
        }
        this.blocks.push(block)
        // 保留最近 100 个 blocks
        if (this.blocks.length > 100) this.blocks.shift()
        this.onBlocksChange?.(this.blocks.slice())
      }

      // 重置状态，等待下一条命令
      this.lastPromptCwd = prompt.cwd
      this.lastPromptShell = prompt.shell
      this.currentOutput = []
      this.currentCommand = ''
      this.waitingForCommand = true
      this.commandStartTime = Date.now()
    } else if (this.waitingForCommand) {
      // prompt 后第一行非空内容是命令本身
      const trimmed = line.replace(/\x1b\[[0-9;]*m/g, '').trim()
      if (trimmed) {
        this.currentCommand = trimmed
        this.waitingForCommand = false
        this.commandStartTime = Date.now()
      }
    } else {
      // 命令输出
      this.currentOutput.push(line)
    }
  }

  // 处理 PTY 原始数据（含多行）
  processData(data: string): void {
    const lines = data.split(/\r?\n/)
    for (const line of lines) {
      if (line.trim() || !this.waitingForCommand) {
        this.processLine(line)
      }
    }
  }

  reset(): void {
    this.blocks = []
    this.currentOutput = []
    this.currentCommand = ''
    this.waitingForCommand = true
    this.onBlocksChange?.([])
  }
}
