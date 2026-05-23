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
  // 窗口动态 resize（弹窗展开/收起）
  resize: (expanded: boolean) => ipcRenderer.invoke('floatingBall:resize', expanded),
  // 聚焦主窗口
  focusMain: () => ipcRenderer.invoke('floatingBall:focusMain'),
  // 隐藏悬浮球
  hide: () => ipcRenderer.invoke('floatingBall:hide'),
})
