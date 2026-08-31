// 主进程调试日志开关。
//
// 与渲染端 src/renderer/utils/debug.ts 对应。主进程的日志输出到启动终端
// （打包后一般不可见），保留其排查价值，但允许在生产环境静音。
//
// 默认：开发模式（未打包）开启；打包后关闭。
// 打包后临时开启：设置环境变量 TTMUX_DEBUG=1 再启动。
import { app } from 'electron'

const enabled = (() => {
  if (process.env.TTMUX_DEBUG === '1') return true
  if (process.env.TTMUX_DEBUG === '0') return false
  try {
    return !app.isPackaged
  } catch {
    return false
  }
})()

export function mlog(tag: string, ...args: unknown[]): void {
  if (!enabled) return
  console.log(`[${tag}]`, ...args)
}

/** 警告始终输出 —— 它们代表真实异常，不该被静音 */
export function mwarn(tag: string, ...args: unknown[]): void {
  console.warn(`[${tag}]`, ...args)
}

export function isMainDebugEnabled(): boolean {
  return enabled
}
