# ttmux — AI-Native Terminal Multiplexer for Windows

> Claude Code / Codex / Gemini 等 AI Agent 的可视化终端伴侣，让命令行 AI 编程体验提升一个维度。

## 为什么用 ttmux？

原生 Claude Code 是一个纯 CLI 工具——你在黑底白字的终端里和 AI 对话，没有可视化反馈、没有多会话管理、没有上下文感知。ttmux 不是替代 Claude Code，而是**包裹它**，在不改变任何 Agent 行为的前提下，给你一个现代化的操作界面。

### 对比原生 Claude Code CLI

| 痛点 | 原生 CLI | ttmux |
|------|----------|-------|
| **上下文用量** | 看不到，只能猜 | 底部状态栏实时显示占用百分比、token 数 |
| **多项目切换** | 开多个终端窗口，互相遮挡 | 侧边栏 Workspace 一键切换，各自独立 |
| **会话恢复** | 手动找 session ID，输入 `--resume` | Vault 面板浏览所有历史会话，双击即恢复 |
| **文件预览** | 切到资源管理器看 | 右侧面板即时预览代码/图片/PDF/Word/Excel/PPT |
| **Git 状态** | 手动 `git diff` | 右侧面板一键查看当前 Diff |
| **工具审批** | 终端里等着按 y/n | 悬浮球弹窗，显示具体命令，一键 Allow/Deny |
| **成本追踪** | 无 | 实时显示消耗金额（通过 hook 数据） |
| **窗口布局** | 无分屏 | 水平/垂直任意分屏，布局自动保存 |
| **截图粘贴** | 需要先保存文件再引用路径 | Ctrl+V 直接粘贴截图，自动生成路径 |

### 核心优势

1. **零侵入** — 不修改任何 Agent 的行为或配置，只读取它们的本地数据
2. **多 Agent 支持** — Claude Code、Claude Code Internal、Codex、OpenCode、Gemini，统一管理
3. **上下文可视化** — 实时看到 token 消耗、剩余空间，避免上下文爆满时措手不及
4. **悬浮球审批** — 全局置顶的审批入口，即使 ttmux 不在前台也能快速响应权限请求
5. **会话不丢失** — 关闭 ttmux 后重启，自动恢复所有工作区布局和终端状态

---

## 功能概览

### 终端

- 多 Workspace + 分屏（水平/垂直），拖拽调整比例
- 基于 xterm.js + node-pty，完整支持 PowerShell / CMD / WSL
- Tab 自动补全（PATH 命令 + 历史命令 + Shift+Tab 循环候选）
- 内嵌浏览器面板（多标签、链接自动在面板内打开）
- 智能粘贴：截图 Ctrl+V 直接保存并插入路径；文件拖拽插入路径
- 自定义命令（通过项目下 `ttmux.json` 定义快捷命令）

### AI Agent 集成

- **Vault 会话浏览** — 扫描 Claude / Codex / Gemini 的本地会话目录，按 Agent 和文件夹分组
- **双击恢复** — 自动 `cd` 到工作目录 + 恢复 Agent 会话（Claude 使用 `--resume`，Codex 使用 `resume <sessionId>`）
- **Open Recent** — 选择最近文件夹后自动启动 Agent 恢复最近会话
- **实时监控** — 状态栏显示：模型名、上下文占用率（进度条）、累计输出 token、当前工具调用、Todo 进度、消耗金额
- **悬浮球** — 全局置顶的上下文水位指示 + 工具审批弹窗（显示具体 bash 命令或文件路径）
- **Session Auto-Resume** — 启动 ttmux 时自动恢复上次的全部工作区布局
- **远端用量回传** — ssh 到服务器后跑的 Claude Code，其上下文占用 / 成本 / 5h·7d 配额经终端流回传到状态栏与悬浮球

### 接回服务器上的现有会话

在 **新建工作区** 中勾选 **接回已有远端 tmux**，填写 Windows OpenSSH 的主机别名和准确的 tmux 会话名。原有 ServerSync 标记的启动入口也受支持。旧记录若只是任意一条 SSH 命令，不会在重启时自动执行；请先绑定已有 tmux。无需安装 Claude hook，也不依赖 Claude 的用量回传。

网络中断后保留窗口，网络恢复时排队重连；也可在侧边栏点 **重新连接**。只有确认本次客户端已挂到目标 tmux 才显示 **已连接**。重新连接不会启动 Claude、创建替代会话或踢走其他客户端。若 tmux 已消失、同名会话已更换，或 SSH 身份验证失败，自动重试暂停。连接需要已验证的 SSH 主机指纹、非交互式 SSH 凭据，以及 Linux 上当前用户可读取的客户端进程信息。

**连接后自动打开 Files → 服务器**，无需再填 SSH 或目录。ServerSync 使用启动时指定的宿主机项目目录；没有传目录的绑定取已核验 tmux 的活动 pane 目录。直接在 Windows 终端输入 OpenSSH 命令时，从当前终端的实际 SSH 进程识别连接；优先采用该终端上报的目录（OSC 7 或既有用量回传），直接指定 tmux 接回目标时读取其目录。没有可用目录报告时打开 SSH 登录目录并标注「登录目录」，不猜其他会话路径。

文件通道沿用 SSH 别名、用户、端口和受支持的密钥或跳板参数，需要非交互认证和远端 Python 3。单击文件可预览，下载箭头可另存；仅读取根目录内的普通文件，不跟随符号链接，预览上限 8 MiB。关闭 Files 后不会因轮询反复弹出。普通 SSH 退出后文件面板切回本地；不安装远端服务，不向终端输入命令。

外部启动器可以发送仅接回的 `run_workspace` 参数，例如：

```json
{"name":"Budget","reuse":true,"remote":{"host":"work-host","session":"budget","root":"/srv/projects/budget"}}
```

`remote` 不能和 `cmd` 混用。`root` 是宿主机目录，原有的 `cwd` 始终是本机目录。IPC 请求已受理不等于远端已接回。

### 远端用量（SSH）

1. 设置 → 远端用量中继 → 复制远端安装命令。
2. 在已 ssh 到服务器的终端里粘贴执行（需要 python3）。它会把 `~/.ttmux/ttmux-relay.py` 配置为 Claude Code 的 statusline 命令和 UserPromptSubmit / PreToolUse / PostToolUse / Stop 四个 hook。
3. 之后在该服务器上运行 `claude`，状态栏出现 `@<主机名>` 与 `5h xx%`，悬浮球 hover 面板可看到该会话。
4. 只对交互式 claude 会话生效；排查时在服务器上设置 `TTMUX_RELAY_DEBUG=/tmp/ttmux-relay.log`；卸载 `python3 ~/.ttmux/ttmux-relay.py --uninstall`（会还原安装前的 statusLine）。服务器上若在 tmux 里运行 claude，需先 `tmux set -g allow-passthrough on`。

原理：Claude Code 以无控制终端的方式运行 statusline 与 hook，脚本不能直接写终端；statusline 只把用量缓存到 `~/.ttmux/usage/<session_id>.json`，四个 hook 读缓存、从 transcript 尾部刷新上下文数，再通过 Claude Code 的 hook 输出字段 `terminalSequence` 发出 `OSC 777` 帧，经 SSH 回到本地 xterm.js 解析后注入现有用量管线。通道内容视为不可信数据，只用于显示，审批不走此通道。

### 界面

- Warp 风格浅色/深色主题，CSS 变量实时切换
- 侧边栏：Workspace 列表 + Git Branch 显示 + 最近会话摘要
- 右侧面板：文件树 / Git Diff / Vault / 智能预览
- 智能预览支持：代码高亮、PDF、Word、Excel、PPT、图片、音视频
- 命令面板（Ctrl+Shift+P）
- 系统托盘最小化 + 后台运行

### 设置

- 默认 Agent（claude-internal / claude / codex / gemini）
- 字体（预置 10 种等宽字体）
- 主题（Warp Light / Warp Dark）
- Shell（PowerShell / CMD / WSL / 自定义）
- 字号、行高、光标样式
- 自动更新服务器地址

---

## 环境要求

- **操作系统**：Windows 10 / 11（x64）
- **从源码构建所需的 Node.js**：>= 22.12.0
- **构建工具**：Inno Setup 6（仅打包 installer 时需要）

## 安装

### 方式一：下载安装包

从 Release 页面下载 `ttmux-x.y.z-x64-setup.exe`，运行安装即可。

解压版和单文件便携版在 Windows 首次运行时会询问运行方式，并为当前用户记住选择：

- **安装到本机**：把完整程序复制到 `%LOCALAPPDATA%\Programs\ttmux`。当前窗口和会话不中断，下次可直接启动该目录内的 `ttmux.exe`，ServerSync 也能探测此位置。
- **便携运行**：继续使用当前副本，不复制程序。若使用解压版，请保留整个解压目录。

安装只接受独立的 ttmux 程序目录；如目标已存在（即使旧版未运行），不会合并、覆盖或关闭任何实例。

### 方式二：从源码构建

```bash
# 克隆项目
git clone https://github.com/basontam/ttmux.git
cd ttmux

# 安装依赖
npm install

# 开发模式（热重载）
npm run dev

# 生产构建
npx electron-vite build

# 打包为可分发的 EXE
node pack.cjs

# 打包为 Setup 安装程序（需要 Inno Setup 6）
# 参见 RELEASE.md 了解完整发版流程
```

测试、解压版和安装包的构建命令见[构建指南](https://github.com/basontam/ttmux/blob/feat/remote-usage-relay/BUILD.md)。

---

## 使用

### 启动后

1. ttmux 打开后自动恢复上次的工作区布局
2. 默认创建一个 PowerShell 终端
3. 在终端中输入 `claude`（或你配置的默认 Agent）即可开始 AI 编程

### 常用操作

- **切换工作区**：点击侧边栏 / Ctrl+1~4
- **新建工作区**：Ctrl+Shift+T
- **分屏**：Ctrl+Shift+D（水平）/ Ctrl+Shift+E（垂直）
- **文件树**：Ctrl+Shift+F
- **Git Diff**：Ctrl+Shift+G
- **Vault 会话历史**：Ctrl+Shift+V
- **命令面板**：Ctrl+Shift+P
- **设置**：Ctrl+,
- **Tab 补全**：Tab 接受 / Shift+Tab 循环候选

### 悬浮球

悬浮球始终置顶显示在屏幕右侧：
- **水位高度** = 当前 Claude 会话的上下文占用百分比
- **颜色**：绿色 → 黄色（>70%） → 红色（>90%）
- **呼吸光环** = Claude 正在工作
- **红色 badge** = 有待审批的工具调用
- 点击悬浮球展开审批面板，显示工具名 + 具体命令，可 Allow / Deny / Always Allow

### Vault（会话历史）

右侧面板切换到 Vault，可以看到所有 Agent 的历史会话：
- 按 Agent 类型（Claude / Codex / Gemini）分组
- 按工作目录分组
- 显示会话标题、消息数、最后更新时间
- **双击** 任意会话 → 自动在当前终端中恢复该会话

---

## 快捷键

| 快捷键 | 功能 |
|--------|------|
| Ctrl+Shift+T | 新建工作区 |
| Ctrl+Shift+D | 水平分屏 |
| Ctrl+Shift+E | 垂直分屏 |
| Ctrl+Shift+W | 关闭工作区 |
| Ctrl+Shift+B | 切换侧边栏 |
| Ctrl+Shift+F | 文件树 |
| Ctrl+Shift+G | Git Diff |
| Ctrl+Shift+V | Vault（会话历史） |
| Ctrl+Shift+P | 命令面板 |
| Ctrl+O | 打开文件夹 |
| Ctrl+, | 设置 |
| Ctrl+1~4 | 切换工作区 1~4 |
| Tab | 接受补全 |
| Shift+Tab | 循环候选 |

---

## 项目结构

```
src/
├── main/                    # Electron 主进程
│   ├── index.ts            # 窗口管理 + PTY 进程池 + IPC
│   ├── claudeMonitor.ts    # Claude 会话实时监控（解析 JSONL）
│   ├── usageRelay.ts        # 远端用量 payload 校验与映射
│   ├── floatingBall.ts     # 悬浮球窗口 + 审批管道
│   ├── vault.ts            # AI Agent 会话历史扫描
│   ├── session.ts          # 工作区布局保存/恢复
│   ├── filesystem.ts       # 文件树、Git diff/status
│   ├── updater.ts          # 自动更新（拉取 latest.json 对比版本）
│   ├── smartPaste.ts       # 截图粘贴 + 文件拖拽
│   ├── customCommands.ts   # 项目自定义命令
│   ├── appMenu.ts          # 原生菜单
│   ├── tray.ts             # 系统托盘
│   └── config.ts           # 用户配置读写
├── preload/                 # contextBridge 安全桥接
│   ├── index.ts            # 主窗口 API
│   └── floatingBall.ts     # 悬浮球 API
├── renderer/                # React 渲染进程
│   ├── App.tsx             # 主布局 + 状态管理
│   ├── components/
│   │   ├── TerminalPane    # xterm.js 终端
│   │   ├── ClaudeUsageBar  # 底部 AI 状态栏
│   │   ├── VaultPane       # 会话历史浏览
│   │   ├── BrowserPane     # 内嵌浏览器
│   │   ├── SplitContainer  # 递归分屏布局
│   │   ├── RightPanel      # 文件树/Diff/Vault/预览
│   │   ├── SmartPreview    # PDF/Word/Excel/PPT/代码/媒体
│   │   └── ...
│   ├── floatingBall/       # 悬浮球 UI（独立窗口）
│   ├── hooks/              # useHotkeys 等
│   └── utils/              # 主题、补全引擎、Agent 检测、OSC 用量帧解码
└── cli/                     # ttmux CLI 工具
resources/remote/ttmux-relay.py  # 服务器端用量中继脚本
```

## 技术栈

| 层 | 技术 |
|----|------|
| 运行时 | Electron 33 + Node.js |
| 前端 | React 18 + TypeScript + Tailwind CSS |
| 终端 | xterm.js 5 + WebGL renderer + node-pty |
| 构建 | electron-vite + @electron/packager + Inno Setup |
| 文档预览 | pdfjs-dist + mammoth + xlsx + jszip |
| 远端用量 | Claude Code statusline + hook terminalSequence（OSC 777）|

## License

MIT
