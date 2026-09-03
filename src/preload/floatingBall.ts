// 悬浮球 preload — 暴露状态更新和操作 API
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('floatingBall', {
  // 接收 ClaudeState 广播
  onStateUpdate: (callback: (state: any) => void) => {
    ipcRenderer.on('claude:update', (_event, states: Record<number, any>) => {
      callback(states)
    })
  },
  // 接收窗口移动事件（驱动液面晃动）
  onMoved: (callback: (dx: number) => void) => {
    ipcRenderer.on('floatingBall:moved', (_event, dx: number) => {
      callback(dx)
    })
  },
  // 接收新的审批请求
  onApprovalNew: (callback: (approval: { id: number; tool: string; toolInput: any; timestamp: number }) => void) => {
    ipcRenderer.on('approval:new', (_event, approval) => {
      callback(approval)
    })
  },
  // 接收审批数量更新
  onApprovalCount: (callback: (count: number) => void) => {
    ipcRenderer.on('approval:count', (_event, count: number) => {
      callback(count)
    })
  },
  // 发送审批响应
  respondApproval: (approvalId: number, response: string) => ipcRenderer.invoke('floatingBall:approvalResponse', approvalId, response),
  // 复杂审批：销毁 socket（hook 回退到终端）并聚焦主窗口
  dismissToMain: (approvalId: number) => ipcRenderer.invoke('floatingBall:dismissToMain', approvalId),
  // 窗口动态 resize（弹窗展开/收起）；可传目标尺寸以适配不同面板高度
  resize: (expanded: boolean, size?: { w: number; h: number }) =>
    ipcRenderer.invoke('floatingBall:resize', expanded, size),
  // 聚焦主窗口
  focusMain: () => ipcRenderer.invoke('floatingBall:focusMain'),
  // 隐藏悬浮球
  hide: () => ipcRenderer.invoke('floatingBall:hide'),

  // ─── B1：非审批类事件队列（error / done）───
  onBallEvents: (callback: (events: any[]) => void) => {
    ipcRenderer.on('ball:events', (_event, events) => callback(events))
  },
  resolveEvent: (eventId: number) => ipcRenderer.invoke('ball:resolveEvent', eventId),
  clearEvents: () => ipcRenderer.invoke('ball:clearEvents'),

  // ─── B4：设置（免打扰 / 穿透 / 尺寸）+ 右键菜单 ───
  getSettings: () => ipcRenderer.invoke('ball:getSettings'),
  setSetting: (key: string, value: any) => ipcRenderer.invoke('ball:setSetting', key, value),
  onSettings: (callback: (s: any) => void) => {
    ipcRenderer.on('ball:settings', (_event, s) => callback(s))
  },
  onSize: (callback: (size: number) => void) => {
    ipcRenderer.on('ball:size', (_event, size: number) => callback(size))
  },
  showMenu: () => ipcRenderer.invoke('ball:showMenu'),

  // ─── B5：点击迷你面板中的会话 → 聚焦对应 pane ───
  focusPane: (paneId: number) => ipcRenderer.invoke('ball:focusPane', paneId),

  // ─── 当前活跃 pane（悬浮球优先显示它的会话）───
  getActivePane: () => ipcRenderer.invoke('claude:getActivePane'),
  onActivePane: (callback: (paneId: number) => void) => {
    ipcRenderer.on('ball:activePane', (_event, paneId: number) => callback(paneId))
  },
})
