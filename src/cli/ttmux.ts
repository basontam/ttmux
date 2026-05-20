#!/usr/bin/env node
// ttmux CLI — 通过 Named Pipe 与运行中的 ttmux 主进程通信
import { createConnection } from 'net'

const PIPE_NAME = process.platform === 'win32' ? '\\\\.\\pipe\\ttmux' : '/tmp/ttmux.sock'

interface CliArgs {
  command: string
  args: string[]
  flags: Record<string, string | boolean>
}

function parseArgs(argv: string[]): CliArgs {
  const command = argv[0] || 'help'
  const rest = argv.slice(1)
  const args: string[] = []
  const flags: Record<string, string | boolean> = {}

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (arg.startsWith('--')) {
      const key = arg.slice(2)
      const next = rest[i + 1]
      if (next && !next.startsWith('--')) {
        flags[key] = next
        i++
      } else {
        flags[key] = true
      }
    } else {
      args.push(arg)
    }
  }

  return { command, args, flags }
}

function call(method: string, params: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(PIPE_NAME)
    const id = Date.now()

    let buffer = ''
    socket.on('data', (data) => {
      buffer += data.toString('utf-8')
      const idx = buffer.indexOf('\n')
      if (idx >= 0) {
        const line = buffer.slice(0, idx)
        try {
          const resp = JSON.parse(line)
          socket.end()
          if (resp.error) reject(new Error(resp.error.message))
          else resolve(resp.result)
        } catch (e: any) {
          reject(e)
        }
      }
    })

    socket.on('error', (err) => {
      reject(new Error(`Cannot connect to ttmux: ${err.message}\n\nIs ttmux running?`))
    })

    socket.on('connect', () => {
      socket.write(JSON.stringify({ id, method, params }) + '\n')
    })
  })
}

const HELP = `
ttmux CLI — Control a running ttmux instance

USAGE:
  ttmux <command> [options]

COMMANDS:
  ping                  Check if ttmux is running
  info                  Show ttmux version and status
  list                  List all workspaces
  new [--name <name>]   Create a new workspace
  split <h|v>           Split the current pane
  send <keys...>        Send keystrokes to the active pane
  browser <url>         Open URL in a browser pane
  notify <title> <body> Send a notification
  capture [--pane <id>] Capture terminal output

EXAMPLES:
  ttmux ping
  ttmux new --name "Build"
  ttmux split h
  ttmux send "ls" Enter
  ttmux browser http://localhost:3000
  ttmux notify "Deploy" "Build succeeded"
`

async function main() {
  const { command, args, flags } = parseArgs(process.argv.slice(2))

  try {
    switch (command) {
      case 'help':
      case '-h':
      case '--help':
        console.log(HELP)
        break

      case 'ping': {
        const r = await call('ping')
        console.log(r)
        break
      }

      case 'info': {
        const r = await call('info')
        console.log(JSON.stringify(r, null, 2))
        break
      }

      case 'list': {
        const r = await call('list_workspaces')
        console.log(JSON.stringify(r, null, 2))
        break
      }

      case 'new': {
        const r = await call('new_workspace', { name: flags.name })
        console.log(`Created workspace: ${JSON.stringify(r)}`)
        break
      }

      case 'split': {
        const dir = args[0] === 'v' ? 'vertical' : 'horizontal'
        await call('split', { direction: dir })
        console.log(`Split ${dir}`)
        break
      }

      case 'send': {
        await call('send_keys', { keys: args.join(' ') })
        console.log('Sent')
        break
      }

      case 'browser': {
        await call('open_browser', { url: args[0] })
        console.log(`Opened ${args[0]}`)
        break
      }

      case 'notify': {
        await call('notify', { title: args[0], body: args[1] })
        console.log('Notification sent')
        break
      }

      case 'capture': {
        const r = await call('capture', { paneId: flags.pane ? Number(flags.pane) : undefined })
        console.log(r)
        break
      }

      default:
        console.error(`Unknown command: ${command}`)
        console.log(HELP)
        process.exit(1)
    }
  } catch (e: any) {
    console.error(`Error: ${e.message}`)
    process.exit(1)
  }
}

main()
