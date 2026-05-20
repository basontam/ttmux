# ttmux — AI 原生终端多路复用器

一款面向 AI 编码时代设计的 Windows 终端工具，深度集成 Claude Code / Codex 等 AI Agent 的会话管理与上下文监控。

## 特性

### 终端核心
- 多标签 + 分屏（水平/垂直），支持拖拽调整大小
- 基于 xterm.js + node-pty，完整支持 PowerShell / CMD / WSL
- Tab 命令自动补全（扫描 PATH + 历史命令 + Shift+Tab 循环候选）
- 内嵌浏览器面板（多标签、链接拦截在面板内打开）

### AI Agent 集成
- **Vault 会话浏览** — 自动扫描 Claude Code / Claude Code Internal / Codex / Gemini 的本地会话历史，按 Agent / 文件夹分组展示
- **双击恢复会话** — 自动 cd 到对应工作目录 + `agent --resume <sessionId>`，无缝继续之前的 AI 对话
- **Open Recent** — 选择最近工作区后自动运行默认 Agent 的 `-c` 恢复最近会话
- **实时上下文监控** — 底部状态栏显示当前 Claude 会话的模型、上下文占用率、累计输出 token、当前工具调用、Todo 进度
- **模型感知** — 从 `settings.json` 读取用户选择的模型（含 `[1m]` 标记），准确计算 context limit

### 界面设计
- Warp 风格浅色/深色主题（基于 Warp 官方配色），通过 CSS 变量实现实时切换
- 应用菜单（File / Edit / View / Window / Help），含 Open Folder、Open Recent、Split 等
- 侧边栏工作区管理（多工作区 + 重命名 + 切换目录）
- 右侧面板：文件树 / Git Diff / Vault / 智能预览（PDF/Word/Excel/PPT/图片/代码/媒体）

### 设置
- 默认 Agent 配置（claude-internal / claude / codex / gemini）
- 字体选择（预置 10 种等宽字体）
- 主题切换（Warp Light / Warp Dark）
- Shell 选择、字号、行高、光标样式等

## 快速开始

### 环境要求
- Node.js >= 18
- Windows 10/11（当前仅支持 Windows）

### 安装依赖
```bash
npm install
```

### 开发模式
```bash
npm run dev
```

### 构建
```bash
npm run build
```

### 打包 EXE
```bash
build_exe.bat
```
输出到 `D:\ttmux-build\ttmux-win32-x64\ttmux.exe`（约 444MB）。

## 项目结构

```
src/
├── main/                 # Electron 主进程
│   ├── index.ts         # 窗口管理 + PTY + IPC
│   ├── appMenu.ts       # 应用菜单（File/Edit/View/Window/Help）
│   ├── claudeMonitor.ts # Claude 用量实时监控
│   ├── vault.ts         # AI Agent 会话历史扫描
│   ├── filesystem.ts    # 文件系统 IPC
│   ├── ssh.ts           # SSH 远程连接
│   └── ...
├── preload/             # 预加载脚本（安全暴露 IPC API）
├── renderer/            # 渲染进程（React + Tailwind）
│   ├── App.tsx          # 主布局 + 主题 Context
│   ├── components/      # UI 组件
│   │   ├── TerminalPane.tsx    # 终端面板（xterm.js + 补全）
│   │   ├── VaultPane.tsx       # 会话历史浏览/恢复
│   │   ├── BrowserPane.tsx     # 内嵌浏览器
│   │   ├── SettingsPanel.tsx   # 设置面板
│   │   └── ...
│   └── utils/
│       ├── themeConfig.ts      # Warp Light/Dark 主题定义
│       └── completionEngine.ts # Tab 补全引擎
└── cli/                 # CLI 工具（ttmux 命令行接口）
```

## 快捷键

| 快捷键 | 功能 |
|--------|------|
| Ctrl+Shift+T | 新建工作区 |
| Ctrl+Shift+D | 水平分屏 |
| Ctrl+Shift+E | 垂直分屏 |
| Ctrl+Shift+W | 关闭工作区 |
| Ctrl+Shift+B | 切换侧边栏 |
| Ctrl+Shift+F | 切换文件树 |
| Ctrl+Shift+G | 切换 Git Diff |
| Ctrl+Shift+V | 切换 Vault（会话历史） |
| Ctrl+Shift+P | 命令面板 |
| Ctrl+O | 打开文件夹 |
| Ctrl+, | 设置 |
| Tab | 接受自动补全 |
| Shift+Tab | 循环切换补全候选 |

## 技术栈

- **运行时**: Electron 33 + Node.js
- **前端**: React 18 + TypeScript + Tailwind CSS
- **终端**: xterm.js 5 + node-pty
- **构建**: electron-vite + electron-packager

## License

MIT
