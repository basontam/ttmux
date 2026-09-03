// 远端用量带内回传 —— OSC 7777 帧体解码
// 帧体格式：ttmux;usage;<base64(json)>；协议见 src/main/usageRelay.ts

export const TTMUX_OSC_CODE = 7777

const PREFIX = 'ttmux;usage;'
const MAX_B64 = 11000   // 约等于主进程 8 KB JSON 上限的 base64 长度

export function decodeTtmuxOsc(data: string): string | null {
  if (typeof data !== 'string' || !data.startsWith(PREFIX)) return null
  const b64 = data.slice(PREFIX.length)
  if (b64.length === 0 || b64.length > MAX_B64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null
  try {
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}
