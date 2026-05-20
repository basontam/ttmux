# ttmux 开发文档

> 基于 Rust 全自研方案，跨平台终端复用器 —— 专为 AI 编码代理设计

---

## 目录

- [1. 项目概述](#1-项目概述)
- [2. 设计目标与产品定位](#2-设计目标与产品定位)
- [3. 系统架构](#3-系统架构)
- [4. 模块详细设计](#4-模块详细设计)
- [5. 终端协议实现](#5-终端协议实现)
- [6. GPU 渲染管线](#6-gpu-渲染管线)
- [7. 字体系统](#7-字体系统)
- [8. PTY 与进程管理](#8-pty-与进程管理)
- [9. 窗口与输入系统](#9-窗口与输入系统)
- [10. UI 组件系统](#10-ui-组件系统)
- [11. 文件树面板](#11-文件树面板)
- [12. Diff 预览面板](#12-diff-预览面板)
- [13. 代码预览面板](#13-代码预览面板)
- [14. 内嵌浏览器（前端预览）](#14-内嵌浏览器前端预览)
- [15. 通知与 Agent 集成](#15-通知与-agent-集成)
- [16. SSH 与远程工作区](#16-ssh-与远程工作区)
- [17. 会话持久化](#17-会话持久化)
- [18. 配置系统](#18-配置系统)
- [19. CLI 与 Socket API](#19-cli-与-socket-api)
- [20. 平台抽象层](#20-平台抽象层)
- [21. 性能目标与优化策略](#21-性能目标与优化策略)
- [22. 测试策略](#22-测试策略)
- [23. 实现顺序](#23-实现顺序)
- [24. 依赖清单](#24-依赖清单)
- [25. 构建与分发](#25-构建与分发)
- [26. 风险评估](#26-风险评估)
- [27. 崩溃恢复与容错](#27-崩溃恢复与容错)
- [28. 无障碍（Accessibility）](#28-无障碍accessibility)
- [29. 内存管理](#29-内存管理)
- [30. 架构决策记录 (ADR)](#30-架构决策记录-adr)
- [31. Windows 平台专项](#31-windows-平台专项)
- [32. 开发者指南](#32-开发者指南)

---

## 1. 项目概述

### 1.1 背景

cmux 是 manaflow-ai 团队开发的 macOS 原生终端应用，专为多 AI 编码代理场景设计。其核心价值在于：

- 垂直标签栏展示 git/PR/端口等上下文元数据
- Agent 完成通知系统（视觉 + 声音）
- 内嵌浏览器与终端的无缝协作
- 会话级持久化与恢复

本项目（ttmux）目标是用 Rust 从零实现一个跨平台版本，首要支持 Windows，同时兼顾 Linux 和 macOS。

### 1.2 为什么全自研

| 考量 | 决策 |
|------|------|
| 渲染管线完全可控 | 自定义终端 + UI overlay 混合渲染 |
| 无上游追踪负担 | 不受 WezTerm/Alacritty 版本变更影响 |
| 二进制体积可控 | 功能完整优先，体积合理即可（不含系统 WebView） |
| 架构自由度 | 可为 Agent 通知和浏览器集成做深度优化 |
| 长期产品定位 | 不受第三方许可证约束（可选 MIT/Apache-2.0） |

### 1.3 命名约定

```
ttmux            项目名称 / 主可执行文件
ttmux-cli        CLI 控制工具（通过 Socket API 与主进程通信）
```

---

## 2. 设计目标与非目标

### 2.1 目标

| 优先级 | 目标 |
|--------|------|
| P0 | 完整的终端仿真（xterm-256color 兼容） |
| P0 | 跨平台：Windows 10+ / Linux / macOS |
| P0 | GPU 加速渲染，60fps 无撕裂 |
| P0 | 分屏（水平/垂直）+ 垂直标签栏 |
| P0 | AI Agent 通知系统 |
| P0 | 文件树面板（项目结构浏览，只读） |
| P0 | Diff 预览面板（变更前后对比，只读） |
| P0 | 智能粘贴（截图粘贴为图片路径、文件拖拽/粘贴为路径） |
| P1 | 内嵌浏览器（前端实时预览 + Agent 自动化） |
| P1 | 代码预览面板（语法高亮，只读） |
| P1 | SSH 远程工作区 |
| P1 | 会话持久化与恢复 |
| P1 | Socket API + CLI 自动化 |
| P2 | 插件系统（Lua/WASM） |
| P2 | 图形协议（Sixel, Kitty Graphics） |

### 2.2 产品定位

ttmux 是 **AI coding 审阅终端**，核心用户动作是"看"而非"写"：

```
传统 IDE 定位:  人写代码 → IDE 辅助
ttmux 定位:    AI 写代码 → 人审阅 + 预览 + 确认
```

因此 ttmux 提供：
- **文件树** — 了解项目结构和 AI 正在操作的位置
- **Diff 视图** — 审阅 AI 每次变更的具体内容（类 VS Code Source Control）
- **代码预览** — 带语法高亮查看文件完整内容
- **浏览器预览** — 实时查看前端构建效果
- **终端 + 通知** — 与 AI Agent 交互的主界面

但**不提供编辑能力**——用户不直接修改代码，而是通过 Agent 指令驱动修改。

### 2.3 非目标

- 不做代码编辑器（无光标定位、无输入、无 LSP 补全）
- 不做通用浏览器（无地址栏、无书签、仅限 localhost + 项目 URL）
- 不做 tmux 的完全替代（不追求 detach/attach 到远程会话）
- 不追求与 Ghostty 配置格式的完全兼容
- 不追求与 Ghostty 配置格式的完全兼容

---

## 3. 系统架构

### 3.1 总体架构图

```
┌─────────────────────────────────────────────────────────────────┐
│                        ttmux 主进程                              │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │                    事件循环 (Event Loop)                    │   │
│  │  winit EventLoop + mio/tokio async runtime               │   │
│  └────────┬──────────────┬──────────────┬───────────────────┘   │
│           │              │              │                        │
│  ┌────────▼────────┐ ┌──▼──────────┐ ┌▼────────────────────┐   │
│  │   输入系统       │ │  渲染系统    │ │  异步任务调度器       │   │
│  │  Keyboard/IME   │ │  wgpu       │ │  tokio runtime      │   │
│  │  Mouse/Touch    │ │  Pipeline   │ │                     │   │
│  └────────┬────────┘ └──┬──────────┘ └┬────────────────────┘   │
│           │              │             │                        │
│  ┌────────▼──────────────▼─────────────▼────────────────────┐   │
│  │                   应用状态 (App State)                      │   │
│  │  ┌───────────┐ ┌───────────┐ ┌────────────┐ ┌─────────┐ │   │
│  │  │ Workspace │ │ Tab       │ │ Pane       │ │ Session │ │   │
│  │  │ Manager   │ │ Manager   │ │ Manager    │ │ Store   │ │   │
│  │  └─────┬─────┘ └─────┬─────┘ └──────┬─────┘ └────┬────┘ │   │
│  └────────┼──────────────┼──────────────┼────────────┼──────┘   │
│           │              │              │            │           │
│  ┌────────▼──────────────▼──────────────▼────────────▼──────┐   │
│  │                    Pane 实例层                              │   │
│  │  ┌──────────────┐ ┌──────────────┐ ┌──────────────────┐  │   │
│  │  │ TerminalPane │ │ BrowserPane  │ │ NotificationPane │  │   │
│  │  │  ├ VT Parser │ │  ├ WebView   │ │  ├ Agent Status  │  │   │
│  │  │  ├ Grid      │ │  ├ JS Bridge │ │  ├ Alert Queue   │  │   │
│  │  │  ├ PTY       │ │  └ Nav State │ │  └ History       │  │   │
│  │  │  └ Renderer  │ └──────────────┘ └──────────────────┘  │   │
│  │  └──────────────┘                                         │   │
│  │  ┌──────────────┐ ┌──────────────┐ ┌──────────────────┐  │   │
│  │  │ FileTreePane │ │ DiffPane     │ │ CodePreviewPane  │  │   │
│  │  │  ├ Watcher   │ │  ├ Git Diff  │ │  ├ Syntax HL    │  │   │
│  │  │  ├ Tree View │ │  ├ Side-by-  │ │  ├ Line Numbers │  │   │
│  │  │  ├ Git State │ │  │   Side    │ │  ├ Scrollback   │  │   │
│  │  │  └ Filter    │ │  └ Inline    │ │  └ Search       │  │   │
│  │  └──────────────┘ └──────────────┘ └──────────────────┘  │   │
│  └───────────────────────────────────────────────────────────┘   │
│                                                                 │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │                   IPC / Socket API                         │   │
│  │  Unix Domain Socket (Linux/macOS) / Named Pipe (Windows)  │   │
│  └──────────────────────────────────────────────────────────┘   │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                     ttmux-cli (独立进程)                          │
│  命令行工具，通过 Socket API 与主进程通信                           │
└─────────────────────────────────────────────────────────────────┘
```

### 3.2 数据流

```
用户输入 → winit → 输入处理器 → 快捷键匹配?
                                    ├─ Yes → 执行 Action (分屏/切标签/通知跳转)
                                    └─ No  → 路由到活动 Pane
                                              ├─ TerminalPane → PTY write
                                              └─ BrowserPane  → WebView event

PTY 输出 → VT Parser → Grid 更新 → 标记脏区域 → 触发重绘
                     ↓
               OSC 序列检测 → 通知引擎 → 更新标签栏/发送系统通知
```

### 3.3 线程模型

```
Main Thread (UI)
├── Event Loop (winit)
├── 渲染提交 (wgpu)
└── UI 状态管理

Async Runtime (tokio, 多线程)
├── PTY I/O tasks (每个 pane 一个)
├── Socket API listener
├── SSH 连接管理
├── 文件监控 (git branch, ports)
└── Agent hook 监听

Render Thread (可选，高级优化)
└── 字形光栅化 + Atlas 管理
```

### 3.4 Crate 拆分

```
ttmux/
├── crates/
│   ├── ttmux-core/          # 核心类型定义、事件系统
│   ├── ttmux-terminal/      # VT 解析器、Grid、终端状态机
│   ├── ttmux-pty/           # 跨平台 PTY 抽象
│   ├── ttmux-render/        # GPU 渲染管线
│   ├── ttmux-font/          # 字体发现、光栅化、缓存
│   ├── ttmux-ui/            # UI 组件（标签栏、分屏、通知）
│   ├── ttmux-input/         # 键盘/鼠标/IME 处理
│   ├── ttmux-filetree/      # 文件树面板（fs watch + git status）
│   ├── ttmux-diff/          # Diff 预览面板（git diff 解析 + 渲染）
│   ├── ttmux-preview/       # 代码预览面板（语法高亮，只读）
│   ├── ttmux-browser/       # WebView 集成（前端预览）
│   ├── ttmux-ssh/           # SSH 客户端
│   ├── ttmux-session/       # 会话持久化
│   ├── ttmux-config/        # 配置解析与热重载
│   ├── ttmux-notify/        # 通知引擎（Agent 集成）
│   ├── ttmux-ipc/           # Socket API
│   └── ttmux-cli/           # CLI 工具
├── src/
│   └── main.rs             # 主入口，组装各 crate
├── Cargo.toml              # workspace
└── docs/
    └── DEVELOPMENT.md      # 本文件
```

---

## 4. 模块详细设计

### 4.1 ttmux-core

核心类型和跨模块共享的基础设施。`ttmux-core` 只定义 ID 类型、几何、颜色和低层事件。
不定义包含领域类型（如 AgentConfig、Url）的动作枚举——那些在 `src/main.rs` 中组合。

```rust
// === ttmux-core: 只定义共享基础类型 ===

// 事件系统（从外部送入主循环的原始事件）
pub enum AppEvent {
    Input(InputEvent),
    PtyOutput { pane_id: PaneId, data: Vec<u8> },
    Resize { width: u32, height: u32 },
    FocusChange { pane_id: PaneId },
    Tick,
    // 领域事件通过 trait object 或 enum_dispatch 传入
    DomainEvent(Box<dyn DomainEvent>),
}

pub trait DomainEvent: Send + 'static {
    fn execute(&self, ctx: &mut AppContext);
}

// 核心 ID 类型（所有 crate 共享，无领域依赖）
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct PaneId(pub u64);

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct TabId(pub u64);

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct WorkspaceId(pub u8);

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct NotificationId(pub u64);

// 几何
#[derive(Clone, Copy)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

// 颜色（终端 256 色 + TrueColor）
#[derive(Clone, Copy)]
pub enum Color {
    Indexed(u8),
    Rgb(u8, u8, u8),
    Default,
}
```

### 4.2 ttmux-terminal

终端仿真核心，是整个项目最复杂的模块。

```rust
pub struct Terminal {
    /// 终端网格（可见区域 + scrollback）
    grid: Grid,
    /// VT 状态机解析器
    parser: Parser,
    /// 终端模式标志（DEC 私有模式等）
    modes: Modes,
    /// 光标状态
    cursor: Cursor,
    /// 颜色方案
    colors: ColorPalette,
    /// 选区状态
    selection: Option<Selection>,
    /// 脏行追踪（优化渲染）
    dirty: DirtyTracker,
    /// 终端标题（OSC 0/2）
    title: String,
    /// 终端大小
    size: TerminalSize,
}

pub struct Grid {
    /// 可见行
    visible: Vec<Row>,
    /// scrollback buffer（环形缓冲）
    scrollback: VecDeque<Row>,
    /// 最大 scrollback 行数
    max_scrollback: usize,
}

pub struct Row {
    cells: Vec<Cell>,
    /// 行是否被修改（脏标记）
    dirty: bool,
    /// 是否为前一行的续行（软换行）
    wrapped: bool,
}

pub struct Cell {
    /// Unicode 字符（支持多 code point 组合）
    content: CompactString,
    /// 前景色
    fg: Color,
    /// 背景色
    bg: Color,
    /// 属性标志（粗体、斜体、下划线等）
    attrs: CellAttrs,
    /// 字符宽度（1 或 2）
    width: u8,
}

bitflags! {
    pub struct CellAttrs: u16 {
        const BOLD          = 0b0000_0000_0001;
        const DIM           = 0b0000_0000_0010;
        const ITALIC        = 0b0000_0000_0100;
        const UNDERLINE     = 0b0000_0000_1000;
        const BLINK         = 0b0000_0001_0000;
        const INVERSE       = 0b0000_0010_0000;
        const HIDDEN        = 0b0000_0100_0000;
        const STRIKETHROUGH = 0b0000_1000_0000;
        const DOUBLE_UNDER  = 0b0001_0000_0000;
        const CURLY_UNDER   = 0b0010_0000_0000;
        const HYPERLINK     = 0b0100_0000_0000;
    }
}
```

### 4.3 ttmux-pty

跨平台 PTY 抽象层。

```rust
/// 平台无关的 PTY 接口
pub trait Pty: Send {
    /// 从 PTY 读取数据
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize>;
    /// 向 PTY 写入数据
    fn write(&mut self, data: &[u8]) -> io::Result<usize>;
    /// 调整终端大小
    fn resize(&mut self, cols: u16, rows: u16) -> io::Result<()>;
    /// 获取子进程 PID（Windows 上为 process handle）
    fn child_id(&self) -> u32;
    /// 等待子进程退出
    fn wait(&mut self) -> io::Result<ExitStatus>;
}

/// PTY 创建配置
pub struct PtyConfig {
    pub shell: PathBuf,
    pub args: Vec<String>,
    pub env: HashMap<String, String>,
    pub working_dir: PathBuf,
    pub initial_cols: u16,
    pub initial_rows: u16,
}

// 平台实现
#[cfg(unix)]
mod unix {
    // posix_openpt + fork + exec
    pub struct UnixPty { master_fd: OwnedFd, child: Child }
}

#[cfg(windows)]
mod windows {
    // ConPTY API (Windows 10 1809+)
    pub struct ConPty {
        pty_handle: HPCON,
        input_pipe: PipeWriter,
        output_pipe: PipeReader,
        process: Child,
    }
}
```

### 4.4 ttmux-render

GPU 渲染管线详细设计见 [第 6 章](#6-gpu-渲染管线)。

### 4.5 ttmux-ui

UI 组件系统详细设计见 [第 10 章](#10-ui-组件系统)。

---

## 5. 终端协议实现

### 5.1 VT 状态机

基于标准 VT100/VT220/xterm 状态机模型：

```
┌─────────┐    0x1B     ┌────────┐    [      ┌─────────┐
│  Ground  │───────────→│ Escape  │────────→│   CSI    │
│(普通字符)│            │         │          │ (控制序列)│
└─────────┘            └────────┘          └─────────┘
     ↑                      │                    │
     │                      │ ]                  │ 参数解析完成
     │                      ▼                    ▼
     │                 ┌────────┐          ┌─────────┐
     │                 │  OSC   │          │ Execute  │
     │                 │(操作系统)│          │ (执行)   │
     │                 └────────┘          └─────────┘
     │                      │                    │
     └──────────────────────┴────────────────────┘
```

### 5.2 必须实现的转义序列

#### CSI 序列（Control Sequence Introducer）

| 序列 | 功能 | 优先级 |
|------|------|--------|
| `CSI n A` | 光标上移 n 行 | P0 |
| `CSI n B` | 光标下移 n 行 | P0 |
| `CSI n C` | 光标右移 n 列 | P0 |
| `CSI n D` | 光标左移 n 列 | P0 |
| `CSI n ; m H` | 光标定位 | P0 |
| `CSI n J` | 清屏 (0=下, 1=上, 2=全, 3=含scrollback) | P0 |
| `CSI n K` | 清行 (0=右, 1=左, 2=全行) | P0 |
| `CSI n m` | SGR 属性设置 | P0 |
| `CSI n ; m r` | 设置滚动区域 | P0 |
| `CSI ? n h/l` | DEC 私有模式 set/reset | P0 |
| `CSI n L` | 插入行 | P0 |
| `CSI n M` | 删除行 | P0 |
| `CSI n @` | 插入字符 | P0 |
| `CSI n P` | 删除字符 | P0 |
| `CSI n S` | 向上滚动 | P0 |
| `CSI n T` | 向下滚动 | P0 |
| `CSI s` | 保存光标位置 | P1 |
| `CSI u` | 恢复光标位置 | P1 |
| `CSI n X` | 擦除字符 | P1 |
| `CSI n b` | 重复字符 | P2 |

#### DEC 私有模式

| 模式号 | 功能 | 优先级 |
|--------|------|--------|
| 1 | DECCKM 光标键模式 | P0 |
| 7 | DECAWM 自动换行 | P0 |
| 12 | 光标闪烁 | P1 |
| 25 | DECTCEM 光标可见性 | P0 |
| 47 | 备用屏幕缓冲区 | P0 |
| 1000 | 鼠标报告（基本） | P0 |
| 1002 | 鼠标按键事件报告 | P0 |
| 1003 | 鼠标所有事件报告 | P1 |
| 1006 | SGR 鼠标模式 | P0 |
| 1049 | 备用屏幕 + 保存光标 | P0 |
| 2004 | 粘贴括号模式 | P0 |

#### OSC 序列（Operating System Command）

| 序列 | 功能 | 优先级 |
|------|------|--------|
| `OSC 0 ; title ST` | 设置窗口标题 | P0 |
| `OSC 2 ; title ST` | 设置窗口标题 | P0 |
| `OSC 7 ; url ST` | 设置工作目录 | P0 |
| `OSC 8 ; params ; url ST` | 超链接 | P1 |
| `OSC 9 ; msg ST` | 系统通知（iTerm2） | P0 |
| `OSC 52 ; c ; data ST` | 剪贴板操作 | P1 |
| `OSC 99 ; msg ST` | 通知（kitty） | P0 |
| `OSC 777 ; notify ; title ; body ST` | 通知（rxvt） | P0 |
| `OSC 10 ; color ST` | 查询/设置前景色 | P2 |
| `OSC 11 ; color ST` | 查询/设置背景色 | P2 |
| `OSC 133 ; A/B/C/D ST` | Shell 集成标记 | P1 |

### 5.3 SGR（Select Graphic Rendition）属性

```rust
fn handle_sgr(&mut self, params: &[u16]) {
    let mut iter = params.iter().peekable();
    while let Some(&param) = iter.next() {
        match param {
            0 => self.reset_attrs(),
            1 => self.set_bold(true),
            2 => self.set_dim(true),
            3 => self.set_italic(true),
            4 => self.set_underline(true),
            5 => self.set_blink(true),
            7 => self.set_inverse(true),
            8 => self.set_hidden(true),
            9 => self.set_strikethrough(true),
            21 => self.set_double_underline(true),
            22 => { self.set_bold(false); self.set_dim(false); }
            23 => self.set_italic(false),
            24 => self.set_underline(false),
            25 => self.set_blink(false),
            27 => self.set_inverse(false),
            28 => self.set_hidden(false),
            29 => self.set_strikethrough(false),
            // 前景色
            30..=37 => self.set_fg(Color::Indexed(param as u8 - 30)),
            38 => self.parse_extended_color(&mut iter, true),
            39 => self.set_fg(Color::Default),
            // 背景色
            40..=47 => self.set_bg(Color::Indexed(param as u8 - 40)),
            48 => self.parse_extended_color(&mut iter, false),
            49 => self.set_bg(Color::Default),
            // 高亮前景
            90..=97 => self.set_fg(Color::Indexed(param as u8 - 90 + 8)),
            // 高亮背景
            100..=107 => self.set_bg(Color::Indexed(param as u8 - 100 + 8)),
            _ => {} // 忽略未知参数
        }
    }
}

fn parse_extended_color(&mut self, iter: &mut Peekable<..>, is_fg: bool) {
    match iter.next() {
        Some(&5) => {
            // 256 色模式: ESC[38;5;{n}m
            if let Some(&idx) = iter.next() {
                let color = Color::Indexed(idx as u8);
                if is_fg { self.set_fg(color) } else { self.set_bg(color) }
            }
        }
        Some(&2) => {
            // TrueColor 模式: ESC[38;2;{r};{g};{b}m
            let r = iter.next().copied().unwrap_or(0) as u8;
            let g = iter.next().copied().unwrap_or(0) as u8;
            let b = iter.next().copied().unwrap_or(0) as u8;
            let color = Color::Rgb(r, g, b);
            if is_fg { self.set_fg(color) } else { self.set_bg(color) }
        }
        _ => {}
    }
}
```

### 5.4 终端兼容性测试矩阵

| 程序 | 关键能力 | 测试要点 |
|------|---------|---------|
| vim/neovim | 备用屏幕、光标定位、SGR | 语法高亮、多窗口 |
| tmux | 嵌套终端、256色 | 状态栏渲染、分屏 |
| htop | 颜色、Unicode 线绘图 | 进度条、树状图 |
| fzf | 备用屏幕、ANSI 颜色 | 实时搜索反馈 |
| git log --graph | UTF-8 线绘图、颜色 | 分支图正确 |
| bat | TrueColor、粗体/斜体 | 语法高亮 |
| delta | TrueColor、超链接 | diff 显示 |
| lazygit | 备用屏幕、鼠标 | 交互操作 |
| claude (Claude Code) | OSC 通知、超链接 | Agent 通知触发 |

---

## 6. GPU 渲染管线

### 6.1 架构概览

```
┌─────────────────────────────────────────────────────────────┐
│                        渲染帧流程                              │
│                                                             │
│  Grid 脏行检测                                               │
│       │                                                     │
│       ▼                                                     │
│  字形查询 ──→ Atlas 缓存命中?                                  │
│       │           │                                         │
│       │      No   ▼                                         │
│       │     FreeType 光栅化 → 上传到 GPU Atlas 纹理            │
│       │           │                                         │
│       ▼      Yes  ▼                                         │
│  构建实例数据 (Instance Buffer)                                │
│  ├── 背景色 Quad 列表                                        │
│  ├── 字形 Quad 列表（UV + 位置）                              │
│  ├── 光标 Quad                                              │
│  ├── 选区高亮 Quad 列表                                      │
│  └── UI Overlay Quad 列表（标签栏、通知）                      │
│       │                                                     │
│       ▼                                                     │
│  GPU 渲染 Pass                                              │
│  Pass 1: 背景色 (实例化渲染)                                  │
│  Pass 2: 字形 (实例化 + 纹理采样)                             │
│  Pass 3: 装饰 (下划线、删除线)                                │
│  Pass 4: UI Overlay (标签栏、通知气泡)                        │
│  Pass 5: 光标 (混合模式)                                     │
│       │                                                     │
│       ▼                                                     │
│  呈现到 Surface                                              │
└─────────────────────────────────────────────────────────────┘
```

### 6.2 wgpu 设备初始化

```rust
pub struct Renderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    surface: wgpu::Surface,
    config: wgpu::SurfaceConfiguration,

    // 渲染管线
    bg_pipeline: wgpu::RenderPipeline,
    glyph_pipeline: wgpu::RenderPipeline,
    decoration_pipeline: wgpu::RenderPipeline,
    ui_pipeline: wgpu::RenderPipeline,
    cursor_pipeline: wgpu::RenderPipeline,

    // 纹理 Atlas
    atlas: GlyphAtlas,

    // Uniform buffer
    projection_uniform: wgpu::Buffer,

    // 实例 buffer（动态大小）
    bg_instances: DynamicBuffer<BgInstance>,
    glyph_instances: DynamicBuffer<GlyphInstance>,
}

#[repr(C)]
#[derive(Copy, Clone, bytemuck::Pod, bytemuck::Zeroable)]
struct GlyphInstance {
    // 屏幕位置 (像素)
    pos: [f32; 2],
    // Atlas 纹理中的 UV 坐标
    uv_min: [f32; 2],
    uv_max: [f32; 2],
    // 字形尺寸 (像素)
    size: [f32; 2],
    // 前景色 (RGBA)
    color: [f32; 4],
}

#[repr(C)]
#[derive(Copy, Clone, bytemuck::Pod, bytemuck::Zeroable)]
struct BgInstance {
    pos: [f32; 2],
    size: [f32; 2],
    color: [f32; 4],
}
```

### 6.3 字形 Atlas 管理

```rust
pub struct GlyphAtlas {
    texture: wgpu::Texture,
    texture_view: wgpu::TextureView,
    /// Atlas 大小 (初始 2048x2048，可扩展)
    size: u32,
    /// 已用区域的行分配器
    allocator: AtlasAllocator,
    /// 字形 key → Atlas 位置 的查找表
    cache: HashMap<GlyphKey, AtlasEntry>,
    /// LRU 淘汰队列
    lru: LruCache<GlyphKey, ()>,
}

#[derive(Hash, Eq, PartialEq, Clone)]
pub struct GlyphKey {
    pub glyph_id: u32,
    pub font_id: FontId,
    pub size_px: u16,      // 像素大小 * 10（避免浮点）
    pub flags: GlyphFlags, // bold, italic 等
    pub subpixel_offset: u8, // 亚像素偏移量化到 4 级
}

pub struct AtlasEntry {
    pub uv_min: [f32; 2],
    pub uv_max: [f32; 2],
    pub size_px: [u16; 2],
    pub bearing: [i16; 2],
}
```

### 6.4 Shader 设计

```wgsl
// glyph.wgsl - 字形渲染着色器

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec4<f32>,
};

struct Uniforms {
    projection: mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(1) @binding(0) var atlas_texture: texture_2d<f32>;
@group(1) @binding(1) var atlas_sampler: sampler;

struct GlyphInstance {
    @location(2) pos: vec2<f32>,
    @location(3) uv_min: vec2<f32>,
    @location(4) uv_max: vec2<f32>,
    @location(5) size: vec2<f32>,
    @location(6) color: vec4<f32>,
};

@vertex
fn vs_main(
    @builtin(vertex_index) vertex_index: u32,
    instance: GlyphInstance,
) -> VertexOutput {
    // 生成 quad 的 4 个顶点 (0,0) (1,0) (0,1) (1,1)
    let x = f32(vertex_index & 1u);
    let y = f32((vertex_index >> 1u) & 1u);

    var out: VertexOutput;
    let world_pos = instance.pos + vec2<f32>(x, y) * instance.size;
    out.position = uniforms.projection * vec4<f32>(world_pos, 0.0, 1.0);
    out.uv = mix(instance.uv_min, instance.uv_max, vec2<f32>(x, y));
    out.color = instance.color;
    return out;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let alpha = textureSample(atlas_texture, atlas_sampler, in.uv).r;
    return vec4<f32>(in.color.rgb, in.color.a * alpha);
}
```

### 6.5 渲染优化策略

| 优化 | 方法 | 预期收益 |
|------|------|---------|
| 脏区域追踪 | 只重建变化行的实例数据 | 减少 95% CPU 开销 |
| 实例化渲染 | 一次 draw call 渲染所有字形 | 减少 GPU 调用开销 |
| Atlas 常驻 | LRU 淘汰，避免频繁光栅化 | 稳态 0 次光栅化/帧 |
| 双缓冲实例 | 前一帧数据不变，后台构建新帧 | 无渲染卡顿 |
| 合并背景色 | 相邻同色 cell 合并为一个 quad | 减少 50%+ quad 数 |
| 跳过不可见 | scrollback 不在视口内的行跳过 | 内存和计算双省 |

---

## 7. 字体系统

### 7.1 字体发现

```rust
pub struct FontSystem {
    /// 系统字体数据库
    database: FontDatabase,
    /// 字体回退链
    fallback_chain: Vec<FontId>,
    /// FreeType 库实例
    ft_library: freetype::Library,
    /// 已加载字体缓存
    loaded: HashMap<FontId, LoadedFont>,
}

pub struct FontConfig {
    /// 主字体族名
    pub family: String,
    /// 字号 (pt)
    pub size: f32,
    /// DPI 缩放
    pub dpi: f32,
    /// 是否启用连字 (ligature)
    pub ligatures: bool,
    /// 粗体字体族（可选，不指定则合成）
    pub bold_family: Option<String>,
    /// 斜体字体族
    pub italic_family: Option<String>,
}

/// 字体回退策略
/// 1. 用户指定的主字体
/// 2. 符号回退 (Nerd Font / Symbols)
/// 3. CJK 回退 (Noto Sans CJK / PingFang / MS YaHei)
/// 4. Emoji 回退 (Noto Color Emoji / Segoe UI Emoji)
/// 5. 最终回退 (Last Resort)
```

### 7.2 字形光栅化

```rust
pub struct GlyphRasterizer {
    ft_library: freetype::Library,
    faces: HashMap<FontId, freetype::Face>,
    /// HarfBuzz 用于 shaping（连字、字距调整）
    hb_fonts: HashMap<FontId, harfbuzz::Font>,
}

impl GlyphRasterizer {
    /// 光栅化单个字形，返回灰度位图
    pub fn rasterize(&self, key: &GlyphKey) -> RasterizedGlyph {
        let face = &self.faces[&key.font_id];
        face.set_pixel_sizes(0, key.size_px as u32 / 10);
        face.load_glyph(key.glyph_id, freetype::face::LoadFlag::RENDER);
        let bitmap = face.glyph().bitmap();

        RasterizedGlyph {
            width: bitmap.width() as u16,
            height: bitmap.rows() as u16,
            bearing_x: face.glyph().bitmap_left() as i16,
            bearing_y: face.glyph().bitmap_top() as i16,
            data: bitmap.buffer().to_vec(),
        }
    }

    /// 文本 shaping（处理连字和字距）
    pub fn shape(&self, font_id: FontId, text: &str) -> Vec<ShapedGlyph> {
        let hb_font = &self.hb_fonts[&font_id];
        let buffer = harfbuzz::Buffer::new();
        buffer.add_str(text);
        buffer.set_direction(harfbuzz::Direction::LTR);
        harfbuzz::shape(hb_font, &buffer, &[]);

        buffer.glyph_infos().iter().zip(buffer.glyph_positions())
            .map(|(info, pos)| ShapedGlyph {
                glyph_id: info.codepoint,
                cluster: info.cluster,
                x_advance: pos.x_advance,
                y_advance: pos.y_advance,
                x_offset: pos.x_offset,
                y_offset: pos.y_offset,
            })
            .collect()
    }
}
```

### 7.3 双宽字符与 CJK 处理

```rust
/// 判断字符显示宽度
pub fn char_width(c: char) -> u8 {
    match unicode_width::UnicodeWidthChar::width(c) {
        Some(0) | None => 0, // 控制字符、组合字符
        Some(1) => 1,        // 半角
        Some(2) => 2,        // 全角 / CJK
        _ => 1,
    }
}

/// 双宽字符在 Grid 中占据两个 Cell
/// Cell[n] = 字符内容 + width=2
/// Cell[n+1] = 占位符 (PLACEHOLDER)，标记为前一个字符的续
```

---

## 8. PTY 与进程管理

### 8.1 Windows ConPTY 实现

```rust
#[cfg(windows)]
pub struct ConPty {
    handle: HPCON,
    input: PipeWriter,
    output: PipeReader,
    process_info: PROCESS_INFORMATION,
}

#[cfg(windows)]
impl ConPty {
    pub fn new(config: &PtyConfig) -> Result<Self> {
        unsafe {
            // 1. 创建管道对
            let (input_read, input_write) = create_pipe()?;
            let (output_read, output_write) = create_pipe()?;

            // 2. 创建伪控制台
            let size = COORD {
                X: config.initial_cols as i16,
                Y: config.initial_rows as i16,
            };
            let mut pty_handle: HPCON = std::ptr::null_mut();
            CreatePseudoConsole(
                size,
                input_read.as_raw_handle(),
                output_write.as_raw_handle(),
                0, // dwFlags
                &mut pty_handle,
            )?;

            // 3. 配置启动信息
            let mut startup_info = STARTUPINFOEXW::default();
            let mut attr_list_size: usize = 0;
            InitializeProcThreadAttributeList(
                std::ptr::null_mut(),
                1,
                0,
                &mut attr_list_size,
            );
            let attr_list = vec![0u8; attr_list_size];
            startup_info.lpAttributeList = attr_list.as_ptr() as _;
            InitializeProcThreadAttributeList(
                startup_info.lpAttributeList,
                1,
                0,
                &mut attr_list_size,
            );
            UpdateProcThreadAttribute(
                startup_info.lpAttributeList,
                0,
                PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
                pty_handle as *mut _,
                std::mem::size_of::<HPCON>(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            );

            // 4. 创建子进程
            let mut process_info = PROCESS_INFORMATION::default();
            CreateProcessW(
                std::ptr::null(),
                shell_command.as_mut_ptr(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                FALSE,
                EXTENDED_STARTUPINFO_PRESENT,
                environment_block.as_ptr() as _,
                working_dir.as_ptr(),
                &startup_info.StartupInfo,
                &mut process_info,
            )?;

            Ok(ConPty {
                handle: pty_handle,
                input: PipeWriter::new(input_write),
                output: PipeReader::new(output_read),
                process_info,
            })
        }
    }

    pub fn resize(&mut self, cols: u16, rows: u16) -> Result<()> {
        unsafe {
            ResizePseudoConsole(
                self.handle,
                COORD { X: cols as i16, Y: rows as i16 },
            )?;
        }
        Ok(())
    }
}
```

### 8.2 Unix PTY 实现

```rust
#[cfg(unix)]
pub struct UnixPty {
    master: OwnedFd,
    child_pid: Pid,
}

#[cfg(unix)]
impl UnixPty {
    pub fn new(config: &PtyConfig) -> Result<Self> {
        // 1. openpty
        let (master, slave) = openpty(None, None)?;

        // 2. 设置初始大小
        let winsize = libc::winsize {
            ws_row: config.initial_rows,
            ws_col: config.initial_cols,
            ws_xpixel: 0,
            ws_ypixel: 0,
        };
        unsafe { libc::ioctl(master.as_raw_fd(), libc::TIOCSWINSZ, &winsize) };

        // 3. 使用 Command + pre_exec 安全创建子进程（避免多线程 fork UB）
        let slave_fd = slave.as_raw_fd();
        let child = unsafe {
            Command::new(&config.shell)
                .args(&config.args)
                .current_dir(&config.working_dir)
                .envs(&config.env)
                .stdin(Stdio::from_raw_fd(slave_fd))
                .stdout(Stdio::from_raw_fd(slave_fd))
                .stderr(Stdio::from_raw_fd(slave_fd))
                .pre_exec(move || {
                    // 创建新会话并设置控制终端
                    libc::setsid();
                    libc::ioctl(slave_fd, libc::TIOCSCTTY, 0);
                    Ok(())
                })
                .spawn()?
        };

        drop(slave);
        Ok(UnixPty { master, child_pid: Pid::from_raw(child.id() as i32) })
    }
}
```

### 8.3 异步 I/O 集成

```rust
/// 每个 Pane 的 PTY I/O 任务
async fn pty_io_task(
    mut pty: Box<dyn Pty>,
    tx: mpsc::Sender<AppEvent>,
    mut rx: mpsc::Receiver<Vec<u8>>,
    pane_id: PaneId,
) {
    let mut read_buf = vec![0u8; 65536]; // 64KB 读缓冲

    loop {
        tokio::select! {
            // PTY → 应用（终端输出）
            result = pty.async_read(&mut read_buf) => {
                match result {
                    Ok(0) => break, // EOF，子进程退出
                    Ok(n) => {
                        let data = read_buf[..n].to_vec();
                        tx.send(AppEvent::PtyOutput { pane_id, data }).await.ok();
                    }
                    Err(e) => {
                        log::error!("PTY read error: {}", e);
                        break;
                    }
                }
            }
            // 应用 → PTY（用户输入）
            Some(data) = rx.recv() => {
                if let Err(e) = pty.write_all(&data) {
                    log::error!("PTY write error: {}", e);
                    break;
                }
            }
        }
    }
}
```

---

## 9. 窗口与输入系统

### 9.1 窗口管理

```rust
pub struct Window {
    winit_window: winit::window::Window,
    renderer: Renderer,
    /// 当前 DPI 缩放因子
    scale_factor: f64,
    /// 窗口像素尺寸
    physical_size: PhysicalSize<u32>,
}

impl Window {
    pub fn handle_event(&mut self, event: winit::event::WindowEvent) {
        match event {
            WindowEvent::Resized(size) => {
                self.physical_size = size;
                self.renderer.resize(size.width, size.height);
                self.recalculate_layout();
            }
            WindowEvent::ScaleFactorChanged { scale_factor, .. } => {
                self.scale_factor = scale_factor;
                self.renderer.update_dpi(scale_factor);
                self.font_system.update_dpi(scale_factor);
            }
            WindowEvent::CloseRequested => {
                self.save_session_and_exit();
            }
            _ => {}
        }
    }
}
```

### 9.2 键盘输入处理

```rust
pub struct InputHandler {
    /// 快捷键绑定表
    keybindings: KeybindingTable,
    /// 当前修饰键状态
    modifiers: Modifiers,
    /// IME 预编辑状态
    ime_state: ImeState,
    /// 死键累积
    dead_key: Option<char>,
}

/// 快捷键定义
pub struct Keybinding {
    pub key: Key,
    pub modifiers: Modifiers,
    pub action: Action,
}

/// 默认快捷键表
fn default_keybindings() -> Vec<Keybinding> {
    vec![
        // 分屏
        kb(Key::D, MOD_CTRL | MOD_SHIFT, Action::SplitVertical),
        kb(Key::E, MOD_CTRL | MOD_SHIFT, Action::SplitHorizontal),
        // 焦点导航
        kb(Key::Left, MOD_ALT, Action::FocusPane(Direction::Left)),
        kb(Key::Right, MOD_ALT, Action::FocusPane(Direction::Right)),
        kb(Key::Up, MOD_ALT, Action::FocusPane(Direction::Up)),
        kb(Key::Down, MOD_ALT, Action::FocusPane(Direction::Down)),
        // 标签
        kb(Key::T, MOD_CTRL | MOD_SHIFT, Action::NewTab),
        kb(Key::W, MOD_CTRL | MOD_SHIFT, Action::CloseCurrentTab),
        // 工作区 (1-8)
        kb(Key::Num1, MOD_CTRL, Action::SwitchWorkspace(1)),
        kb(Key::Num2, MOD_CTRL, Action::SwitchWorkspace(2)),
        // ...
        // 通知
        kb(Key::U, MOD_CTRL | MOD_SHIFT, Action::JumpToNotification),
        // 剪贴板
        kb(Key::C, MOD_CTRL | MOD_SHIFT, Action::Copy),
        kb(Key::V, MOD_CTRL | MOD_SHIFT, Action::Paste),
    ]
}

impl InputHandler {
    pub fn handle_key_event(&mut self, event: KeyEvent) -> Option<InputResult> {
        // 1. 检查 IME 状态
        if self.ime_state.is_composing() {
            return self.handle_ime_key(event);
        }

        // 2. 尝试匹配快捷键
        if let Some(action) = self.keybindings.match_key(event.key, self.modifiers) {
            return Some(InputResult::Action(action));
        }

        // 3. 编码为终端输入序列
        if let Some(bytes) = encode_key_to_terminal(event, self.modifiers) {
            return Some(InputResult::TerminalInput(bytes));
        }

        None
    }
}

/// 键盘输入编码为终端字节序列
fn encode_key_to_terminal(key: Key, mods: Modifiers) -> Option<Vec<u8>> {
    match key {
        Key::Character(c) => {
            if mods.ctrl() && c.is_ascii_lowercase() {
                // Ctrl+A = 0x01, Ctrl+B = 0x02, ...
                Some(vec![(c as u8) - b'a' + 1])
            } else {
                let mut buf = [0u8; 4];
                let s = c.encode_utf8(&mut buf);
                Some(s.as_bytes().to_vec())
            }
        }
        Key::Enter => Some(vec![0x0D]),
        Key::Backspace => Some(vec![0x7F]),
        Key::Tab => Some(vec![0x09]),
        Key::Escape => Some(vec![0x1B]),
        Key::Up => Some(b"\x1B[A".to_vec()),    // 或 \x1BOA (应用模式)
        Key::Down => Some(b"\x1B[B".to_vec()),
        Key::Right => Some(b"\x1B[C".to_vec()),
        Key::Left => Some(b"\x1B[D".to_vec()),
        Key::Home => Some(b"\x1B[H".to_vec()),
        Key::End => Some(b"\x1B[F".to_vec()),
        Key::PageUp => Some(b"\x1B[5~".to_vec()),
        Key::PageDown => Some(b"\x1B[6~".to_vec()),
        Key::Delete => Some(b"\x1B[3~".to_vec()),
        Key::F(n) => encode_function_key(n, mods),
        _ => None,
    }
}
```

### 9.3 IME（输入法）处理

```rust
pub struct ImeState {
    /// 当前预编辑字符串
    preedit: String,
    /// 光标在预编辑中的位置
    cursor_pos: usize,
    /// 是否处于组合状态
    composing: bool,
}

impl InputHandler {
    pub fn handle_ime_event(&mut self, event: ImeEvent) -> Option<InputResult> {
        match event {
            ImeEvent::Preedit(text, cursor) => {
                self.ime_state.preedit = text;
                self.ime_state.cursor_pos = cursor.unwrap_or(0);
                self.ime_state.composing = !text.is_empty();
                Some(InputResult::ImeUpdate(self.ime_state.clone()))
            }
            ImeEvent::Commit(text) => {
                self.ime_state.composing = false;
                self.ime_state.preedit.clear();
                Some(InputResult::TerminalInput(text.into_bytes()))
            }
            ImeEvent::Disabled => {
                self.ime_state.composing = false;
                None
            }
        }
    }
}
```

### 9.4 智能粘贴系统（Screenshot + File Paste）

AI Agent（如 Claude Code）支持接收图片和文件路径作为上下文输入。ttmux 的智能粘贴系统将剪贴板中的截图自动保存为文件并粘贴路径，将拖拽/复制的文件直接粘贴为路径文本。

#### 粘贴行为矩阵

| 剪贴板内容 | 粘贴行为 | 输出到终端 |
|-----------|---------|-----------|
| **截图（图片数据）** | 保存为 PNG → 粘贴绝对路径 | `/tmp/ttmux-paste/screenshot-2026-05-19-143022.png` |
| **文件复制（Explorer/Finder）** | 提取文件路径 → 粘贴 | `/Users/foo/project/src/main.rs` |
| **多文件复制** | 逐个路径，空格分隔 | `path1 path2 path3` |
| **文件拖拽到终端** | 提取路径 → 粘贴 | `/path/to/dragged/file.ts` |
| **图片文件拖拽** | 粘贴路径（不转换） | `/path/to/image.png` |
| **纯文本** | 正常粘贴 | 原始文本 |

#### 实现

```rust
pub struct SmartPaste {
    /// 截图保存目录
    screenshot_dir: PathBuf,
    /// 是否启用智能粘贴（可禁用回退到原始行为）
    enabled: bool,
    /// 文件路径格式
    path_format: PathFormat,
}

pub enum PathFormat {
    Absolute,                  // /full/path/to/file
    RelativeToProject,         // src/main.rs (相对于项目根)
    Quoted,                    // "/path/with spaces/file"
}

#[derive(Debug)]
pub enum ClipboardContent {
    /// 纯文本
    Text(String),
    /// 图片数据（截图）
    Image { data: Vec<u8>, format: ImageFormat },
    /// 文件引用（从文件管理器复制的）
    Files(Vec<PathBuf>),
}

pub enum ImageFormat {
    Png,
    Jpeg,
    Bmp,
}

impl SmartPaste {
    pub fn new() -> Self {
        let screenshot_dir = std::env::temp_dir().join("ttmux-paste");
        std::fs::create_dir_all(&screenshot_dir).ok();
        Self {
            screenshot_dir,
            enabled: true,
            path_format: PathFormat::Absolute,
        }
    }

    /// 处理粘贴动作，返回应写入终端的文本
    pub fn process_paste(&self, clipboard: &ClipboardContent) -> String {
        if !self.enabled {
            return match clipboard {
                ClipboardContent::Text(t) => t.clone(),
                _ => String::new(),
            };
        }

        match clipboard {
            ClipboardContent::Text(text) => text.clone(),

            ClipboardContent::Image { data, format } => {
                // 保存截图到临时文件
                let timestamp = chrono::Local::now().format("%Y-%m-%d-%H%M%S");
                let ext = match format {
                    ImageFormat::Png => "png",
                    ImageFormat::Jpeg => "jpg",
                    ImageFormat::Bmp => "bmp",
                };
                let filename = format!("screenshot-{}.{}", timestamp, ext);
                let path = self.screenshot_dir.join(&filename);

                if std::fs::write(&path, data).is_ok() {
                    self.format_path(&path)
                } else {
                    String::new()
                }
            }

            ClipboardContent::Files(paths) => {
                paths.iter()
                    .map(|p| self.format_path(p))
                    .collect::<Vec<_>>()
                    .join(" ")
            }
        }
    }

    fn format_path(&self, path: &Path) -> String {
        let path_str = path.to_string_lossy();
        // 路径包含空格时加引号
        if path_str.contains(' ') {
            format!("\"{}\"", path_str)
        } else {
            path_str.to_string()
        }
    }
}
```

#### 平台特定的剪贴板图片读取

```rust
/// 从系统剪贴板读取内容（区分文本、图片、文件）
pub fn read_clipboard() -> Result<ClipboardContent> {
    #[cfg(target_os = "windows")]
    {
        read_clipboard_windows()
    }
    #[cfg(target_os = "macos")]
    {
        read_clipboard_macos()
    }
    #[cfg(target_os = "linux")]
    {
        read_clipboard_linux()
    }
}

#[cfg(target_os = "windows")]
fn read_clipboard_windows() -> Result<ClipboardContent> {
    use windows::Win32::System::DataExchange::*;
    use windows::Win32::System::Ole::*;

    unsafe {
        OpenClipboard(None)?;

        // 优先检查文件列表 (CF_HDROP)
        if let Ok(handle) = GetClipboardData(CF_HDROP.0 as u32) {
            let file_count = DragQueryFileW(handle as _, 0xFFFFFFFF, None);
            let mut files = Vec::new();
            for i in 0..file_count {
                let mut buf = [0u16; 260];
                DragQueryFileW(handle as _, i, Some(&mut buf));
                let path = String::from_utf16_lossy(&buf);
                files.push(PathBuf::from(path.trim_end_matches('\0')));
            }
            CloseClipboard()?;
            return Ok(ClipboardContent::Files(files));
        }

        // 检查图片 (CF_DIBV5 或 CF_PNG)
        let cf_png = RegisterClipboardFormatW(w!("PNG"));
        if let Ok(handle) = GetClipboardData(cf_png) {
            let data = read_global_alloc(handle);
            CloseClipboard()?;
            return Ok(ClipboardContent::Image {
                data,
                format: ImageFormat::Png,
            });
        }

        // 回退到文本 (CF_UNICODETEXT)
        if let Ok(handle) = GetClipboardData(CF_UNICODETEXT.0 as u32) {
            let text = read_unicode_text(handle);
            CloseClipboard()?;
            return Ok(ClipboardContent::Text(text));
        }

        CloseClipboard()?;
        Ok(ClipboardContent::Text(String::new()))
    }
}

#[cfg(target_os = "macos")]
fn read_clipboard_macos() -> Result<ClipboardContent> {
    // NSPasteboard: 检查 public.png → public.file-url → public.utf8-plain-text
    // 通过 objc2 crate 调用 Cocoa API
    todo!()
}

#[cfg(target_os = "linux")]
fn read_clipboard_linux() -> Result<ClipboardContent> {
    // X11: 检查 TARGETS → image/png → text/uri-list → UTF8_STRING
    // Wayland: wl-paste --list-types → 选择最优格式
    todo!()
}
```

#### 拖拽文件处理

```rust
impl Window {
    pub fn handle_drop_event(&mut self, event: winit::event::WindowEvent) {
        match event {
            WindowEvent::DroppedFile(path) => {
                // 文件拖入终端 pane → 插入路径文本
                let formatted = self.smart_paste.format_path(&path);
                if let Some(pane) = self.active_terminal_pane() {
                    pane.write_to_pty(formatted.as_bytes());
                }
            }
            WindowEvent::HoveredFile(path) => {
                // 拖拽悬停时显示预览指示器
                self.show_drop_indicator(&path);
            }
            WindowEvent::HoveredFileCancelled => {
                self.hide_drop_indicator();
            }
            _ => {}
        }
    }
}
```

#### 截图临时文件管理

```rust
impl SmartPaste {
    /// 清理过期截图（默认保留 24 小时）
    pub fn cleanup_old_screenshots(&self, max_age: Duration) {
        if let Ok(entries) = std::fs::read_dir(&self.screenshot_dir) {
            for entry in entries.flatten() {
                if let Ok(metadata) = entry.metadata() {
                    if let Ok(modified) = metadata.modified() {
                        if modified.elapsed().unwrap_or_default() > max_age {
                            std::fs::remove_file(entry.path()).ok();
                        }
                    }
                }
            }
        }
    }

    /// 会话结束时可选清理
    pub fn cleanup_session_screenshots(&self) {
        // 由配置决定是否自动清理
        if self.cleanup_on_exit {
            std::fs::remove_dir_all(&self.screenshot_dir).ok();
        }
    }
}
```

---

## 10. UI 组件系统

### 10.1 布局系统

```rust
/// 分屏布局采用二叉树模型
pub enum LayoutNode {
    /// 叶子节点：单个 Pane
    Leaf(PaneId),
    /// 内部节点：分割
    Split {
        direction: SplitDirection,
        /// 分割比例 (0.0 - 1.0)
        ratio: f32,
        left: Box<LayoutNode>,
        right: Box<LayoutNode>,
    },
}

pub enum SplitDirection {
    Horizontal, // 上下分
    Vertical,   // 左右分
}

impl LayoutNode {
    /// 给定总区域，计算每个 Pane 的实际 Rect
    pub fn compute_rects(&self, area: Rect) -> Vec<(PaneId, Rect)> {
        match self {
            LayoutNode::Leaf(id) => vec![(*id, area)],
            LayoutNode::Split { direction, ratio, left, right } => {
                let (left_area, right_area) = area.split(*direction, *ratio);
                let mut result = left.compute_rects(left_area);
                result.extend(right.compute_rects(right_area));
                result
            }
        }
    }

    /// 在指定方向分割一个 Pane
    pub fn split_pane(
        &mut self,
        target: PaneId,
        new_pane: PaneId,
        direction: SplitDirection,
    ) -> bool {
        match self {
            LayoutNode::Leaf(id) if *id == target => {
                let old = LayoutNode::Leaf(target);
                let new = LayoutNode::Leaf(new_pane);
                *self = LayoutNode::Split {
                    direction,
                    ratio: 0.5,
                    left: Box::new(old),
                    right: Box::new(new),
                };
                true
            }
            LayoutNode::Split { left, right, .. } => {
                left.split_pane(target, new_pane, direction)
                    || right.split_pane(target, new_pane, direction)
            }
            _ => false,
        }
    }
}
```

### 10.2 垂直标签栏

```rust
pub struct TabBar {
    /// 标签栏宽度 (像素)
    width: f32,
    /// 标签列表
    tabs: Vec<TabEntry>,
    /// 当前活动标签
    active: TabId,
    /// 滚动偏移
    scroll_offset: f32,
}

pub struct TabEntry {
    pub id: TabId,
    pub title: String,
    /// 工作目录（从 OSC 7 获取）
    pub cwd: Option<PathBuf>,
    /// Git 分支名
    pub git_branch: Option<String>,
    /// PR 编号和状态
    pub pr_status: Option<PrStatus>,
    /// 监听端口列表
    pub ports: Vec<u16>,
    /// 是否有未读通知
    pub has_notification: bool,
    /// 通知计数
    pub notification_count: u32,
    /// 最后活动时间
    pub last_active: Instant,
}

/// 元数据采集器（后台任务）
pub struct MetadataCollector {
    /// 定时扫描间隔
    interval: Duration,
}

impl MetadataCollector {
    /// 获取指定目录的 git 分支
    async fn get_git_branch(cwd: &Path) -> Option<String> {
        let output = Command::new("git")
            .args(["rev-parse", "--abbrev-ref", "HEAD"])
            .current_dir(cwd)
            .output()
            .await
            .ok()?;
        String::from_utf8(output.stdout).ok().map(|s| s.trim().to_string())
    }

    /// 扫描监听端口
    async fn get_listening_ports(pid: u32) -> Vec<u16> {
        #[cfg(target_os = "linux")]
        {
            // 解析 /proc/{pid}/net/tcp
            parse_proc_net_tcp(pid).await
        }
        #[cfg(target_os = "windows")]
        {
            // 调用 GetExtendedTcpTable
            get_tcp_connections_for_pid(pid).await
        }
        #[cfg(target_os = "macos")]
        {
            // lsof -i -P -n -p {pid}
            parse_lsof_output(pid).await
        }
    }
}
```

### 10.3 标签栏渲染

```rust
impl TabBar {
    pub fn render(&self, renderer: &mut Renderer, area: Rect) {
        // 背景
        renderer.draw_rect(area, self.theme.sidebar_bg);

        let mut y = area.y + self.scroll_offset;
        let tab_height = 64.0; // 每个标签高度

        for tab in &self.tabs {
            let tab_rect = Rect {
                x: area.x,
                y,
                width: area.width,
                height: tab_height,
            };

            // 活动标签高亮
            if tab.id == self.active {
                renderer.draw_rect(tab_rect, self.theme.tab_active_bg);
                // 左边框指示器
                renderer.draw_rect(
                    Rect { x: area.x, y, width: 3.0, height: tab_height },
                    self.theme.accent_color,
                );
            }

            // 通知指示（蓝色圆点）
            if tab.has_notification {
                renderer.draw_circle(
                    Point { x: area.x + area.width - 12.0, y: y + 8.0 },
                    4.0,
                    self.theme.notification_color,
                );
            }

            // 标题文本
            renderer.draw_text(
                &tab.title,
                Point { x: area.x + 12.0, y: y + 8.0 },
                self.theme.text_primary,
                FontSize::Small,
            );

            // Git 分支
            if let Some(branch) = &tab.git_branch {
                renderer.draw_text(
                    &format!(" {}", branch),
                    Point { x: area.x + 12.0, y: y + 28.0 },
                    self.theme.text_secondary,
                    FontSize::XSmall,
                );
            }

            // 端口列表
            if !tab.ports.is_empty() {
                let ports_str = tab.ports.iter()
                    .map(|p| format!(":{}", p))
                    .collect::<Vec<_>>()
                    .join(" ");
                renderer.draw_text(
                    &ports_str,
                    Point { x: area.x + 12.0, y: y + 44.0 },
                    self.theme.text_dim,
                    FontSize::XSmall,
                );
            }

            y += tab_height;
        }
    }
}
```

### 10.4 通知面板

```rust
pub struct NotificationPanel {
    visible: bool,
    notifications: VecDeque<Notification>,
    max_display: usize,
}

pub struct Notification {
    pub id: NotificationId,
    pub source: NotificationSource,
    pub title: String,
    pub body: String,
    pub timestamp: Instant,
    pub pane_id: PaneId,
    pub read: bool,
}

pub enum NotificationSource {
    /// OSC 9/99/777 序列
    Terminal,
    /// ttmux notify CLI 命令
    Cli,
    /// Agent hook 触发
    AgentHook { agent_name: String },
    /// 进程退出
    ProcessExit { exit_code: i32 },
}
```

---

## 11. 文件树面板

### 11.1 设计定位

文件树是**只读导航工具**，帮助用户了解项目结构和 AI Agent 正在操作的文件位置。

```
┌─────────────────────────────┐
│ 📁 ttmux/                   │  ← 项目根
│  ├── 📁 crates/             │
│  │   ├── 📁 ttmux-core/    │
│  │   │   ├── 🟢 lib.rs     │  ← 绿色 = 新增
│  │   │   └──    mod.rs     │
│  │   ├── 📁 ttmux-diff/    │  ← 文件夹高亮 = 内含变更
│  │   │   ├── 🟡 parser.rs  │  ← 黄色 = 已修改
│  │   │   └── 🔴 old.rs     │  ← 红色 = 已删除
│  │   └── ...               │
│  ├──    Cargo.toml         │
│  └── 🟡 README.md          │
├─────────────────────────────┤
│ Unstaged: 3  Staged: 1     │  ← 底部 Git 状态摘要
└─────────────────────────────┘
```

### 11.2 核心功能

| 功能 | 说明 | 交互 |
|------|------|------|
| 树形展开/折叠 | 目录层级浏览 | 点击/方向键 |
| Git 状态着色 | M=黄, A=绿, D=红, U=橙 | 自动更新 |
| 文件变更高亮 | Agent 修改的文件闪烁标记 | 自动 |
| 快速跳转 | 模糊搜索文件名 | Ctrl+P |
| 在 Diff 面板打开 | 选中文件查看变更 | Enter |
| 在代码预览打开 | 查看文件完整内容 | Ctrl+Enter |
| **引用到终端** | 将文件路径插入活动终端光标处 | **双击 / 拖拽到终端 pane** |
| **多选引用** | 多个文件路径批量插入 | **Shift+点击多选后拖拽** |
| .gitignore 过滤 | 尊重 ignore 规则 | 可切换显示 |
| 监控实时更新 | fs watcher 追踪变更 | 自动 |

### 11.2.1 文件引用交互设计

AI Agent 需要知道用户在讨论哪个文件。ttmux 提供两种方式将文件"喂"给 Agent：

```
方式 1: 双击引用
┌─ File Tree ──────────┐    ┌─ Terminal (Claude Code) ──────────────┐
│  📁 src/             │    │                                       │
│    ├── main.rs       │    │ > claude                              │
│    ├── config.rs  ◀══╪═══▶│ ? What would you like to do?          │
│    └── lib.rs        │    │ > @src/config.rs 这个文件的validate   │
│                      │    │   逻辑需要加入长度校验                    │
└──────────────────────┘    └───────────────────────────────────────┘
        双击 config.rs         光标处自动插入文件路径

方式 2: 拖拽引用（支持多文件）
┌─ File Tree ──────────┐    ┌─ Terminal ────────────────────────────┐
│  📁 src/             │    │                                       │
│    ├── [main.rs] ════╪═══▶│ > src/main.rs src/config.rs           │
│    ├── [config.rs]═══╪═══▶│                                       │
│    └── lib.rs        │    │                                       │
└──────────────────────┘    └───────────────────────────────────────┘
        选中多个文件拖到终端      空格分隔的路径列表
```

#### 引用格式配置

| 模式 | 输出格式 | 适用场景 |
|------|---------|---------|
| `path` (默认) | `src/config.rs` | Claude Code、通用 Agent |
| `at-mention` | `@src/config.rs` | 支持 @ 引用的 Agent |
| `absolute` | `/home/user/project/src/config.rs` | 需要绝对路径时 |
| `quoted` | `"src/config.rs"` | 路径含空格 |
| `markdown` | `` `src/config.rs` `` | Markdown 上下文 |

### 11.3 数据模型

```rust
pub struct FileTreePane {
    /// 项目根目录
    root: PathBuf,
    /// 树形节点
    tree: FileNode,
    /// 展开状态
    expanded: HashSet<PathBuf>,
    /// 当前选中项
    selected: Option<PathBuf>,
    /// 搜索/过滤
    filter: Option<String>,
    /// Git 文件状态缓存
    git_status: HashMap<PathBuf, GitFileStatus>,
    /// 文件系统监控句柄
    watcher: notify::RecommendedWatcher,
    /// 滚动偏移
    scroll_offset: f32,
    /// Agent 活动文件追踪（最近被 Agent 修改的文件）
    agent_active_files: Vec<(PathBuf, Instant)>,
    /// 多选集合（用于批量引用）
    multi_selected: Vec<PathBuf>,
    /// 引用格式配置
    reference_format: FileReferenceFormat,
    /// 拖拽状态
    drag_state: Option<DragState>,
}

pub struct FileNode {
    pub name: String,
    pub path: PathBuf,
    pub kind: FileNodeKind,
    pub children: Vec<FileNode>,
    pub git_status: GitFileStatus,
}

pub enum FileNodeKind {
    Directory,
    File { size: u64, extension: Option<String> },
    Symlink { target: PathBuf },
}

#[derive(Clone, Copy, PartialEq)]
pub enum GitFileStatus {
    Unmodified,
    Modified,      // 黄色
    Added,         // 绿色
    Deleted,       // 红色
    Renamed,       // 蓝色
    Untracked,     // 灰色
    Conflicted,    // 橙色
}

impl FileTreePane {
    /// 从 git status 更新文件状态
    pub async fn refresh_git_status(&mut self) -> Result<()> {
        let output = Command::new("git")
            .args(["status", "--porcelain=v2", "--untracked-files=normal"])
            .current_dir(&self.root)
            .output()
            .await?;

        self.git_status.clear();
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            if let Some((path, status)) = parse_git_status_line(line) {
                self.git_status.insert(self.root.join(path), status);
            }
        }
        self.propagate_status_to_parents();
        Ok(())
    }

    /// Agent 修改文件时的回调
    pub fn mark_agent_activity(&mut self, path: &Path) {
        self.agent_active_files.push((path.to_owned(), Instant::now()));
        // 自动展开到该文件
        self.reveal_path(path);
    }

    /// 展开路径上的所有父目录
    fn reveal_path(&mut self, path: &Path) {
        let mut current = path.parent();
        while let Some(parent) = current {
            if parent == self.root { break; }
            self.expanded.insert(parent.to_owned());
            current = parent.parent();
        }
    }
}
```

### 11.4 文件引用系统（拖拽 + 双击 → 终端）

```rust
/// 文件引用格式
#[derive(Clone, Copy)]
pub enum FileReferenceFormat {
    /// 相对于项目根: src/config.rs
    RelativePath,
    /// 带 @ 前缀: @src/config.rs
    AtMention,
    /// 绝对路径: /home/user/project/src/config.rs
    AbsolutePath,
    /// 引号包裹: "src/config.rs"
    Quoted,
    /// Markdown 代码: `src/config.rs`
    Markdown,
}

/// 拖拽状态
pub struct DragState {
    /// 拖拽中的文件列表
    files: Vec<PathBuf>,
    /// 拖拽起始位置
    start_pos: Point,
    /// 是否已超出拖拽阈值（区分点击和拖拽）
    threshold_exceeded: bool,
}

impl FileTreePane {
    /// 双击文件：将路径引用插入到活动终端
    pub fn on_double_click(&self, path: &Path) -> Action {
        let reference = self.format_reference(path);
        Action::InsertTextToActiveTerminal { text: reference }
    }

    /// 开始拖拽
    pub fn on_drag_start(&mut self, pos: Point) {
        let files = if self.multi_selected.is_empty() {
            // 单选：拖拽当前选中
            self.selected.iter().cloned().collect()
        } else {
            // 多选：拖拽全部已选
            self.multi_selected.clone()
        };
        self.drag_state = Some(DragState {
            files,
            start_pos: pos,
            threshold_exceeded: false,
        });
    }

    /// 拖拽释放到目标 pane
    pub fn on_drop_to_pane(&mut self, target_pane: PaneId) -> Option<Action> {
        let drag = self.drag_state.take()?;
        if !drag.threshold_exceeded { return None; }

        let text = drag.files.iter()
            .map(|p| self.format_reference(p))
            .collect::<Vec<_>>()
            .join(" ");

        Some(Action::InsertTextToPane { pane_id: target_pane, text })
    }

    /// Shift+点击多选
    pub fn on_shift_click(&mut self, path: &Path) {
        if self.multi_selected.contains(&path.to_owned()) {
            self.multi_selected.retain(|p| p != path);
        } else {
            self.multi_selected.push(path.to_owned());
        }
    }

    /// 格式化文件引用文本
    fn format_reference(&self, path: &Path) -> String {
        let relative = path.strip_prefix(&self.root).unwrap_or(path);
        let rel_str = relative.to_string_lossy();

        match self.reference_format {
            FileReferenceFormat::RelativePath => rel_str.to_string(),
            FileReferenceFormat::AtMention => format!("@{}", rel_str),
            FileReferenceFormat::AbsolutePath => path.to_string_lossy().to_string(),
            FileReferenceFormat::Quoted => {
                if rel_str.contains(' ') {
                    format!("\"{}\"", rel_str)
                } else {
                    rel_str.to_string()
                }
            }
            FileReferenceFormat::Markdown => format!("`{}`", rel_str),
        }
    }
}

/// Action 枚举扩展
pub enum Action {
    // ... 已有 actions ...

    /// 向活动终端 pane 的光标位置插入文本
    InsertTextToActiveTerminal { text: String },
    /// 向指定 pane 插入文本
    InsertTextToPane { pane_id: PaneId, text: String },
}

/// 执行引用动作：将文本写入目标 PTY
impl App {
    fn handle_insert_text(&self, pane_id: PaneId, text: &str) {
        if let Some(pane) = self.get_terminal_pane(pane_id) {
            // 写入 PTY（等同于用户键入）
            pane.write_to_pty(text.as_bytes());
        }
    }
}
```

#### 拖拽视觉反馈

```rust
impl FileTreePane {
    /// 拖拽过程中的视觉反馈
    pub fn render_drag_overlay(&self, renderer: &mut Renderer, cursor_pos: Point) {
        if let Some(drag) = &self.drag_state {
            if !drag.threshold_exceeded { return; }

            // 半透明浮动标签显示拖拽中的文件数量
            let label = if drag.files.len() == 1 {
                drag.files[0].file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_string()
            } else {
                format!("{} files", drag.files.len())
            };

            let badge_rect = Rect {
                x: cursor_pos.x + 12.0,
                y: cursor_pos.y - 8.0,
                width: label.len() as f32 * 8.0 + 16.0,
                height: 24.0,
            };

            renderer.draw_rounded_rect(badge_rect, 4.0, Color::rgba(0.2, 0.4, 0.8, 0.85));
            renderer.draw_text(&label, badge_rect.center(), Color::WHITE, FontSize::Small);
        }
    }
}

/// 目标 pane 的拖拽接收指示器
impl TerminalPane {
    pub fn render_drop_target_indicator(&self, renderer: &mut Renderer, area: Rect) {
        // 当文件从文件树拖拽悬浮在终端 pane 上方时
        // 显示蓝色边框 + "Drop to insert path" 提示
        renderer.draw_rect_outline(area, 2.0, Color::ACCENT_BLUE);
        renderer.draw_text(
            "释放以插入文件路径",
            Point { x: area.center_x(), y: area.y + 4.0 },
            Color::ACCENT_BLUE,
            FontSize::XSmall,
        );
    }
}
```

### 11.5 文件系统监控

```rust
impl FileTreePane {
    /// 初始化 fs watcher（增量更新，不全量扫描）
    fn setup_watcher(root: &Path, tx: mpsc::Sender<FileTreeEvent>) -> Result<notify::RecommendedWatcher> {
        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                let _ = tx.blocking_send(match event.kind {
                    EventKind::Create(_) => FileTreeEvent::Created(event.paths),
                    EventKind::Modify(_) => FileTreeEvent::Modified(event.paths),
                    EventKind::Remove(_) => FileTreeEvent::Removed(event.paths),
                    _ => return,
                });
            }
        })?;
        watcher.watch(root, RecursiveMode::Recursive)?;
        Ok(watcher)
    }
}

enum FileTreeEvent {
    Created(Vec<PathBuf>),
    Modified(Vec<PathBuf>),
    Removed(Vec<PathBuf>),
}
```

---

## 12. Diff 预览面板

### 12.1 设计定位

Diff 面板是 ttmux 的**核心审阅工具**——AI 每次修改代码后，用户在此查看"改了什么"。支持 Side-by-Side 和 Inline 两种视图。

```
┌─ src/main.rs ──────────────────── Side-by-Side ─────────────────────┐
│                                                                      │
│  旧版本 (HEAD)              │  新版本 (Working Tree)                  │
│ ─────────────────────────── │ ──────────────────────────────────────  │
│  10 │ fn main() {           │  10 │ fn main() {                      │
│  11 │     let config =      │  11 │     let config =                 │
│  12 │       Config::new();  │  12 │       Config::load_from_file()?; │ ← 修改
│  13 │                       │  13 │     config.validate()?;          │ ← 新增
│  14 │     run(config);      │  14 │                                  │
│  15 │ }                     │  15 │     run(config);                 │
│                             │  16 │ }                                │
│                                                                      │
├──────────────────────────────────────────────────────────────────────┤
│ +2 insertions, -1 deletion  │  [Inline] [Side-by-Side] [Prev] [Next] │
└──────────────────────────────────────────────────────────────────────┘
```

### 12.2 核心功能

| 功能 | 说明 |
|------|------|
| **Side-by-Side** | 左旧右新双栏对比，对齐行号 |
| **Inline (Unified)** | 单栏显示，红删绿增 |
| **语法高亮** | 变更内容保持语法着色 |
| **行内差异** | 同一行内高亮具体修改的字符 |
| **Hunk 导航** | Prev/Next 跳转到下一个变更块 |
| **文件级导航** | 多文件变更时切换文件 |
| **Staged vs Unstaged** | 分别查看暂存区和工作区 diff |
| **历史 Diff** | 查看任意两个 commit 间的差异 |
| **自动刷新** | Agent 写入文件后自动更新 diff |
| **折叠未变更区域** | 默认折叠，只显示变更上下文 |

### 12.3 数据模型

```rust
pub struct DiffPane {
    /// 当前展示的 diff 数据
    diff: FileDiff,
    /// 视图模式
    view_mode: DiffViewMode,
    /// 当前活动 hunk 索引
    active_hunk: usize,
    /// 滚动位置
    scroll_offset: f32,
    /// 展开的上下文行数（默认 3）
    context_lines: usize,
    /// diff 来源
    source: DiffSource,
    /// 语法高亮器
    highlighter: SyntaxHighlighter,
}

pub enum DiffViewMode {
    SideBySide,
    Inline,
}

pub enum DiffSource {
    /// 工作区 vs HEAD
    WorkingTree { path: PathBuf },
    /// 暂存区 vs HEAD
    Staged { path: PathBuf },
    /// 任意两个 ref 之间
    Commits { path: PathBuf, from: String, to: String },
    /// Agent 单次操作的所有变更
    AgentChange { change_id: String },
}

pub struct FileDiff {
    pub path: PathBuf,
    pub old_content: Option<String>,
    pub new_content: Option<String>,
    pub hunks: Vec<DiffHunk>,
    pub stats: DiffStats,
}

pub struct DiffHunk {
    /// 旧文件起始行号
    pub old_start: usize,
    pub old_count: usize,
    /// 新文件起始行号
    pub new_start: usize,
    pub new_count: usize,
    /// hunk 内的行变更
    pub lines: Vec<DiffLine>,
}

pub enum DiffLine {
    Context(String),
    Added(String),
    Removed(String),
}

pub struct DiffStats {
    pub insertions: usize,
    pub deletions: usize,
    pub files_changed: usize,
}
```

### 12.4 Git Diff 解析

```rust
/// 使用 git 命令获取 diff 数据
pub async fn get_working_tree_diff(root: &Path, file: &Path) -> Result<FileDiff> {
    let relative = file.strip_prefix(root)?;

    // 获取 diff 输出
    let output = Command::new("git")
        .args(["diff", "--no-color", "-U3", "--", relative.to_str().unwrap()])
        .current_dir(root)
        .output()
        .await?;

    let diff_text = String::from_utf8_lossy(&output.stdout);
    parse_unified_diff(&diff_text, file)
}

/// 获取暂存区 diff
pub async fn get_staged_diff(root: &Path, file: &Path) -> Result<FileDiff> {
    let relative = file.strip_prefix(root)?;
    let output = Command::new("git")
        .args(["diff", "--cached", "--no-color", "-U3", "--", relative.to_str().unwrap()])
        .current_dir(root)
        .output()
        .await?;

    let diff_text = String::from_utf8_lossy(&output.stdout);
    parse_unified_diff(&diff_text, file)
}

/// 解析 unified diff 格式
fn parse_unified_diff(text: &str, path: &Path) -> Result<FileDiff> {
    let mut hunks = Vec::new();
    let mut current_hunk: Option<DiffHunk> = None;
    let mut insertions = 0;
    let mut deletions = 0;

    for line in text.lines() {
        if line.starts_with("@@") {
            // Hunk 头: @@ -old_start,old_count +new_start,new_count @@
            if let Some(hunk) = current_hunk.take() {
                hunks.push(hunk);
            }
            current_hunk = Some(parse_hunk_header(line)?);
        } else if let Some(ref mut hunk) = current_hunk {
            match line.chars().next() {
                Some('+') => {
                    hunk.lines.push(DiffLine::Added(line[1..].to_string()));
                    insertions += 1;
                }
                Some('-') => {
                    hunk.lines.push(DiffLine::Removed(line[1..].to_string()));
                    deletions += 1;
                }
                _ => {
                    let content = if line.is_empty() { "" } else { &line[1..] };
                    hunk.lines.push(DiffLine::Context(content.to_string()));
                }
            }
        }
    }
    if let Some(hunk) = current_hunk {
        hunks.push(hunk);
    }

    Ok(FileDiff {
        path: path.to_owned(),
        old_content: None, // 按需加载
        new_content: None,
        hunks,
        stats: DiffStats { insertions, deletions, files_changed: 1 },
    })
}
```

### 12.5 行内差异计算（Word-level Diff）

```rust
/// 计算同一行内的字符级差异
/// 用于高亮行内具体修改了哪些字符
pub fn compute_inline_diff(old_line: &str, new_line: &str) -> Vec<InlineSegment> {
    // 使用 Myers diff 算法或 patience diff 计算字符级差异
    let old_words: Vec<&str> = split_into_tokens(old_line);
    let new_words: Vec<&str> = split_into_tokens(new_line);

    let ops = diff::slice(&old_words, &new_words);
    let mut segments = Vec::new();

    for op in ops {
        match op {
            diff::Result::Both(word, _) => {
                segments.push(InlineSegment::Same(word.to_string()));
            }
            diff::Result::Left(word) => {
                segments.push(InlineSegment::Removed(word.to_string()));
            }
            diff::Result::Right(word) => {
                segments.push(InlineSegment::Added(word.to_string()));
            }
        }
    }
    segments
}

pub enum InlineSegment {
    Same(String),
    Added(String),   // 绿色背景
    Removed(String), // 红色背景
}

/// 将代码行拆分为有意义的 token（而非按字符）
fn split_into_tokens(line: &str) -> Vec<&str> {
    // 按标识符边界、标点、空格拆分
    // 保证 diff 结果对人类可读
    let mut tokens = Vec::new();
    let mut start = 0;
    let chars: Vec<char> = line.chars().collect();

    for i in 1..chars.len() {
        let prev_kind = char_kind(chars[i - 1]);
        let curr_kind = char_kind(chars[i]);
        if prev_kind != curr_kind {
            tokens.push(&line[start..i]);
            start = i;
        }
    }
    if start < line.len() {
        tokens.push(&line[start..]);
    }
    tokens
}
```

### 12.6 渲染策略

```rust
impl DiffPane {
    pub fn render_side_by_side(&self, renderer: &mut Renderer, area: Rect) {
        let half_width = area.width / 2.0 - 1.0; // 1px 中间分隔线

        // 左半: 旧文件
        let left_area = Rect { width: half_width, ..area };
        // 右半: 新文件
        let right_area = Rect { x: area.x + half_width + 2.0, width: half_width, ..area };

        // 中间分割线
        renderer.draw_rect(
            Rect { x: area.x + half_width, y: area.y, width: 1.0, height: area.height },
            self.theme.border_color,
        );

        let mut left_y = area.y - self.scroll_offset;
        let mut right_y = area.y - self.scroll_offset;

        for hunk in &self.diff.hunks {
            for line in &hunk.lines {
                match line {
                    DiffLine::Context(text) => {
                        // 两边都画
                        self.draw_line(renderer, left_area.x, left_y, text, LineStyle::Normal);
                        self.draw_line(renderer, right_area.x, right_y, text, LineStyle::Normal);
                        left_y += self.line_height;
                        right_y += self.line_height;
                    }
                    DiffLine::Removed(text) => {
                        // 只画左边，红色背景
                        self.draw_line(renderer, left_area.x, left_y, text, LineStyle::Removed);
                        left_y += self.line_height;
                        // 右边空行对齐
                        right_y += self.line_height;
                    }
                    DiffLine::Added(text) => {
                        // 只画右边，绿色背景
                        self.draw_line(renderer, right_area.x, right_y, text, LineStyle::Added);
                        right_y += self.line_height;
                        // 左边空行对齐
                        left_y += self.line_height;
                    }
                }
            }
        }
    }
}
```

---

## 13. 代码预览面板

### 13.1 设计定位

代码预览面板提供**只读、带语法高亮**的文件查看能力。用户不能编辑，但可以浏览完整文件内容。相当于 `bat` 或 VS Code 的只读编辑器。

```
┌─ src/config.rs ─────────── Line 42/156 ─── Rust ──┐
│  40 │ impl Config {                                │
│  41 │     pub fn load_from_file(                   │
│  42 │         path: impl AsRef<Path>,              │ ← 当前行高亮
│  43 │     ) -> Result<Self> {                      │
│  44 │         let content = std::fs::read_to_      │
│  45 │             string(path.as_ref())?;          │
│  46 │         let config: Config =                 │
│  47 │             toml::from_str(&content)?;       │
│  48 │         config.validate()?;                  │
│  49 │         Ok(config)                           │
│  50 │     }                                        │
│  51 │                                              │
│  52 │     fn validate(&self) -> Result<()> {       │
│  53 │         if self.font.size < 6.0 {            │
│  54 │             bail!("Font size too small");     │
│  55 │         }                                    │
│  56 │         Ok(())                               │
│  57 │     }                                        │
│  58 │ }                                            │
├────────────────────────────────────────────────────┤
│ 🔍 Search: validate                      [2 of 5] │
└────────────────────────────────────────────────────┘
```

### 13.2 核心功能

| 功能 | 说明 | 快捷键 |
|------|------|--------|
| 语法高亮 | 200+ 语言支持 (tree-sitter) | 自动检测 |
| 行号显示 | 带当前行高亮 | — |
| 搜索 | 文件内文本搜索 + 高亮匹配 | Ctrl+F |
| 跳转到行 | 快速定位到指定行号 | Ctrl+G |
| 折叠 | 基于缩进/语法的代码折叠 | — |
| 符号大纲 | 函数/类/结构体列表 | Ctrl+O |
| 面包屑导航 | 显示当前位置的语法路径 | — |
| 从文件树打开 | 选中文件后查看 | Ctrl+Enter |
| 从 Diff 面板跳转 | 点击行号跳转到完整文件 | — |
| 只读保护 | 所有键盘输入不写入文件 | — |
| Mini-map | 右侧缩略图导航（可选） | — |

### 13.3 数据模型

```rust
pub struct CodePreviewPane {
    /// 当前打开的文件路径
    file_path: Option<PathBuf>,
    /// 文件内容（行数组）
    lines: Vec<String>,
    /// 语法高亮 token 数据
    highlights: Vec<Vec<HighlightSpan>>,
    /// 语言类型
    language: Option<Language>,
    /// tree-sitter 解析树（用于折叠和大纲）
    syntax_tree: Option<tree_sitter::Tree>,
    /// 滚动位置（行号）
    scroll_line: usize,
    /// 当前高亮行
    cursor_line: Option<usize>,
    /// 搜索状态
    search: SearchState,
    /// 折叠区域
    folded_ranges: Vec<Range<usize>>,
    /// 文件变更状态（侧边栏标记哪些行被修改）
    line_changes: HashMap<usize, LineChangeType>,
}

pub struct HighlightSpan {
    pub start: usize,  // 列起始 (byte offset)
    pub end: usize,    // 列结束
    pub style: HighlightStyle,
}

pub enum HighlightStyle {
    Keyword,
    Function,
    Type,
    String,
    Number,
    Comment,
    Operator,
    Variable,
    Constant,
    Attribute,
    Namespace,
    Punctuation,
}

pub struct SearchState {
    pub query: String,
    pub matches: Vec<SearchMatch>,
    pub current_match: usize,
    pub active: bool,
}

pub struct SearchMatch {
    pub line: usize,
    pub start_col: usize,
    pub end_col: usize,
}

pub enum LineChangeType {
    Added,
    Modified,
    Deleted,
}
```

### 13.4 语法高亮方案

```rust
/// 使用 tree-sitter 进行语法分析
/// 相比正则表达式方案：更准确、支持增量解析、可提供折叠和大纲
pub struct SyntaxHighlighter {
    /// tree-sitter 解析器
    parser: tree_sitter::Parser,
    /// 语言 → 语法定义 的映射
    languages: HashMap<String, HighlightConfig>,
    /// 主题色映射
    theme: HighlightTheme,
}

impl SyntaxHighlighter {
    /// 解析文件并生成高亮数据
    pub fn highlight(&mut self, source: &str, language: &str) -> Vec<Vec<HighlightSpan>> {
        let lang_config = match self.languages.get(language) {
            Some(config) => config,
            None => return self.fallback_highlight(source), // 未知语言回退
        };

        self.parser.set_language(lang_config.language).unwrap();
        let tree = self.parser.parse(source, None).unwrap();

        let mut highlighter = tree_sitter_highlight::Highlighter::new();
        let highlights = highlighter.highlight(
            lang_config,
            source.as_bytes(),
            None,
            |lang_name| self.languages.get(lang_name),
        ).unwrap();

        self.convert_to_spans(source, highlights)
    }

    /// 支持的语言列表（优先覆盖 AI coding 常见语言）
    pub fn supported_languages() -> &'static [&'static str] {
        &[
            "rust", "typescript", "javascript", "python", "go",
            "java", "kotlin", "swift", "c", "cpp", "csharp",
            "html", "css", "json", "toml", "yaml", "markdown",
            "bash", "sql", "dockerfile", "graphql", "vue",
            "svelte", "tsx", "jsx", "zig", "ruby", "php",
        ]
    }
}

/// 从文件扩展名推断语言
pub fn detect_language(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()? {
        "rs" => Some("rust"),
        "ts" | "mts" | "cts" => Some("typescript"),
        "tsx" => Some("tsx"),
        "js" | "mjs" | "cjs" => Some("javascript"),
        "jsx" => Some("jsx"),
        "py" => Some("python"),
        "go" => Some("go"),
        "java" => Some("java"),
        "kt" | "kts" => Some("kotlin"),
        "swift" => Some("swift"),
        "c" | "h" => Some("c"),
        "cpp" | "cc" | "cxx" | "hpp" => Some("cpp"),
        "cs" => Some("csharp"),
        "html" | "htm" => Some("html"),
        "css" | "scss" | "less" => Some("css"),
        "json" => Some("json"),
        "toml" => Some("toml"),
        "yaml" | "yml" => Some("yaml"),
        "md" => Some("markdown"),
        "sh" | "bash" | "zsh" => Some("bash"),
        "sql" => Some("sql"),
        "vue" => Some("vue"),
        "svelte" => Some("svelte"),
        "zig" => Some("zig"),
        _ => None,
    }
}
```

### 13.5 与其他面板的联动

```rust
/// 从文件树打开代码预览
impl FileTreePane {
    pub fn on_file_selected(&self, path: &Path) -> Action {
        Action::OpenCodePreview { path: path.to_owned(), line: None }
    }

    pub fn on_file_diff_requested(&self, path: &Path) -> Action {
        Action::OpenDiff { source: DiffSource::WorkingTree { path: path.to_owned() } }
    }
}

/// 从 Diff 面板跳转到代码预览的指定行
impl DiffPane {
    pub fn on_line_clicked(&self, line_number: usize) -> Action {
        Action::OpenCodePreview {
            path: self.diff.path.clone(),
            line: Some(line_number),
        }
    }
}

/// 从 Agent 通知跳转
impl NotificationEngine {
    pub fn on_agent_file_change(&self, path: &Path, line: Option<usize>) -> Vec<Action> {
        vec![
            // 文件树高亮
            Action::FileTreeReveal { path: path.to_owned() },
            // 自动打开 diff
            Action::OpenDiff { source: DiffSource::WorkingTree { path: path.to_owned() } },
        ]
    }
}
```

### 13.6 性能优化

```rust
/// 大文件处理策略
impl CodePreviewPane {
    const MAX_HIGHLIGHT_LINES: usize = 10_000;
    const VIEWPORT_BUFFER: usize = 50; // 视口外缓冲行数

    /// 只对可见区域 ± buffer 进行语法高亮
    pub fn highlight_viewport(&mut self) {
        let viewport_start = self.scroll_line.saturating_sub(Self::VIEWPORT_BUFFER);
        let viewport_end = (self.scroll_line + self.visible_lines() + Self::VIEWPORT_BUFFER)
            .min(self.lines.len());

        // 仅对视口范围内重新高亮
        if self.needs_rehighlight(viewport_start, viewport_end) {
            let visible_source = self.lines[viewport_start..viewport_end].join("\n");
            let spans = self.highlighter.highlight(&visible_source, &self.language_name());
            self.highlights.splice(viewport_start..viewport_end, spans);
        }
    }

    /// 文件超过阈值时降级策略
    pub fn open_file(&mut self, path: &Path) -> Result<()> {
        let metadata = std::fs::metadata(path)?;

        if metadata.len() > 10 * 1024 * 1024 {
            // > 10MB: 只加载前 N 行，提示文件过大
            self.load_partial(path, 50_000)?;
            self.show_truncation_warning = true;
        } else if self.lines.len() > Self::MAX_HIGHLIGHT_LINES {
            // > 10000 行: 使用视口高亮策略
            self.highlight_mode = HighlightMode::Viewport;
        } else {
            // 正常: 全量高亮
            self.highlight_mode = HighlightMode::Full;
        }
        Ok(())
    }
}
```

---

## 14. 内嵌浏览器（前端预览）

### 14.1 设计定位

内嵌浏览器的首要用途是**前端项目的实时预览**——AI Agent 修改了前端代码后，用户无需切换窗口即可看到效果。

```
┌─ Browser: localhost:3000 ──────── 🔄 Auto-Refresh ─┐
│                                                     │
│  ┌─────────────────────────────────────────────┐   │
│  │                                             │   │
│  │          [实际渲染的前端页面]                  │   │
│  │                                             │   │
│  │     用户看到 AI 修改后的实时效果              │   │
│  │                                             │   │
│  └─────────────────────────────────────────────┘   │
│                                                     │
├─────────────────────────────────────────────────────┤
│ ← → 🔄 │ localhost:3000/dashboard  │ DevTools [F12]│
└─────────────────────────────────────────────────────┘
```

与通用浏览器的区别：

| 通用浏览器 | ttmux 浏览器面板 |
|-----------|-----------------|
| 地址栏可自由输入 | 无地址栏，通过 CLI/API 打开 URL |
| 书签、扩展、下载 | 无 |
| 多标签页 | 单页面 per pane |
| 通用网页浏览 | 限定 localhost + 允许列表 |
| 独立进程 | 作为 pane 嵌入布局 |

### 14.2 前端预览特有功能

| 功能 | 说明 |
|------|------|
| **自动刷新** | 检测到文件变更后自动 reload 页面 |
| **HMR 感知** | Vite/Webpack HMR 无需手动刷新 |
| **多视口预览** | 同时打开 mobile/tablet/desktop 宽度 |
| **Console 输出** | 显示 JS console.log/error（集成到通知） |
| **网络请求查看** | 简化版 Network 面板（API 调用列表） |
| **元素审查** | 可打开 DevTools（F12） |
| **截图** | 一键截取当前页面（用于 Agent 反馈） |
| **Agent 自动化** | JS API 支持 Agent 操作页面 |

### 14.3 自动刷新机制

```rust
pub struct BrowserPane {
    webview: wry::WebView,
    url: Url,
    /// 是否启用自动刷新
    auto_refresh: bool,
    /// 关联的项目根目录
    project_root: Option<PathBuf>,
    /// 文件变更防抖计时器
    refresh_debounce: Option<Instant>,
    /// 防抖间隔 (默认 300ms)
    debounce_ms: u64,
}

impl BrowserPane {
    /// 文件变更回调
    pub fn on_file_changed(&mut self, path: &Path) {
        if !self.auto_refresh { return; }

        // 判断是否为前端相关文件
        let should_refresh = match path.extension().and_then(|e| e.to_str()) {
            Some("html" | "css" | "scss" | "less") => true,
            Some("js" | "ts" | "jsx" | "tsx" | "vue" | "svelte") => true,
            Some("json") if path.file_name() == Some("package.json".as_ref()) => true,
            _ => false,
        };

        if should_refresh {
            // 防抖：300ms 内多次变更只触发一次
            self.refresh_debounce = Some(Instant::now());
            // 实际刷新在 tick() 中执行
        }
    }

    /// 每帧检查是否需要执行刷新
    pub fn tick(&mut self) {
        if let Some(last_change) = self.refresh_debounce {
            if last_change.elapsed() > Duration::from_millis(self.debounce_ms) {
                self.webview.evaluate_script("location.reload()").ok();
                self.refresh_debounce = None;
            }
        }
    }

    /// 注入 console 拦截脚本（将前端 log 转发到通知系统）
    fn inject_console_bridge(&self) {
        let script = r#"
            (function() {
                const orig = { log: console.log, error: console.error, warn: console.warn };
                ['log', 'error', 'warn'].forEach(level => {
                    console[level] = function(...args) {
                        orig[level].apply(console, args);
                        window.ipc.postMessage(JSON.stringify({
                            type: 'console',
                            level: level,
                            message: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')
                        }));
                    };
                });
                window.addEventListener('error', e => {
                    window.ipc.postMessage(JSON.stringify({
                        type: 'console',
                        level: 'error',
                        message: `${e.message} at ${e.filename}:${e.lineno}`
                    }));
                });
            })();
        "#;
        self.webview.evaluate_script(script).ok();
    }
}
```

### 14.4 URL 白名单与安全

```rust
pub struct BrowserSecurity {
    /// 允许访问的 URL 模式
    allowed_patterns: Vec<UrlPattern>,
}

impl BrowserSecurity {
    pub fn default_rules() -> Self {
        Self {
            allowed_patterns: vec![
                UrlPattern::Localhost,                    // localhost:*
                UrlPattern::Loopback,                    // 127.0.0.1:*
                UrlPattern::Domain("github.com"),        // GitHub PR/issues
                UrlPattern::Domain("*.github.io"),       // GitHub Pages
                UrlPattern::Scheme("file"),              // 本地文件
                UrlPattern::Custom(String::new()),       // 用户自定义
            ],
        }
    }

    pub fn is_allowed(&self, url: &Url) -> bool {
        self.allowed_patterns.iter().any(|p| p.matches(url))
    }
}
```

---

## 15. 通知与 Agent 集成

### 15.1 通知引擎架构

```
┌─────────────────────────────────────────────────────┐
│                 通知引擎 (NotifyEngine)                │
│                                                     │
│  ┌───────────────────────────────────────────────┐  │
│  │              通知源 (Sources)                   │  │
│  │                                               │  │
│  │  ┌─────────────┐ ┌──────────┐ ┌───────────┐  │  │
│  │  │ OSC 解析器   │ │ CLI 监听 │ │ Hook 回调  │  │  │
│  │  │ 9/99/777    │ │ ttmux    │ │ Agent事件  │  │  │
│  │  │             │ │ notify   │ │           │  │  │
│  │  └──────┬──────┘ └────┬─────┘ └─────┬─────┘  │  │
│  └─────────┼─────────────┼─────────────┼────────┘  │
│            └─────────────┼─────────────┘           │
│                          ▼                          │
│  ┌───────────────────────────────────────────────┐  │
│  │           通知处理管线 (Pipeline)                │  │
│  │                                               │  │
│  │  去重 → 优先级排序 → 规则过滤 → 分发            │  │
│  └───────────────────────────┬───────────────────┘  │
│                              │                      │
│            ┌─────────────────┼─────────────────┐    │
│            ▼                 ▼                 ▼    │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────┐ │
│  │ 标签栏更新    │  │ 系统通知      │  │ 面板记录  │ │
│  │ (蓝圈 + 计数) │  │ (Toast)      │  │ (历史)   │ │
│  └──────────────┘  └──────────────┘  └──────────┘ │
└─────────────────────────────────────────────────────┘
```

### 15.2 Agent 检测与集成

```rust
/// 支持的 AI Agent 类型
pub enum AgentType {
    ClaudeCode,
    Codex,
    OpenCode,
    Pi,
    Amp,
    CursorCli,
    Gemini,
    RovoDev,
    Copilot,
    CodeBuddy,
    Factory,
    Qoder,
    Custom(String),
}

/// Agent 会话状态
pub struct AgentSession {
    pub agent_type: AgentType,
    pub pane_id: PaneId,
    pub session_id: String,
    pub status: AgentStatus,
    /// 恢复命令
    pub resume_command: Option<String>,
    /// 最后活动时间
    pub last_active: Instant,
}

pub enum AgentStatus {
    Running,
    WaitingForInput,  // Agent 等待用户确认
    Completed,
    Error(String),
}

/// Agent 检测器：通过分析 PTY 输出识别运行中的 Agent
pub struct AgentDetector {
    patterns: Vec<AgentPattern>,
}

struct AgentPattern {
    agent_type: AgentType,
    /// 启动命令匹配
    command_regex: Regex,
    /// 输出特征匹配（用于识别状态变化）
    output_patterns: Vec<(Regex, AgentStatus)>,
    /// 默认恢复命令模板
    resume_template: String,
}

impl AgentDetector {
    pub fn new() -> Self {
        Self {
            patterns: vec![
                AgentPattern {
                    agent_type: AgentType::ClaudeCode,
                    command_regex: regex!(r"^claude\b"),
                    output_patterns: vec![
                        (regex!(r"Waiting for your"), AgentStatus::WaitingForInput),
                        (regex!(r"Task completed"), AgentStatus::Completed),
                    ],
                    resume_template: "claude --resume".into(),
                },
                AgentPattern {
                    agent_type: AgentType::Codex,
                    command_regex: regex!(r"^codex\b"),
                    output_patterns: vec![
                        (regex!(r"\? "), AgentStatus::WaitingForInput),
                    ],
                    resume_template: "codex --continue".into(),
                },
                // ... 其他 Agent
            ],
        }
    }
}
```

### 15.3 ttmux notify CLI 协议

```rust
/// CLI 通知命令格式
/// ttmux notify [--title TITLE] [--body BODY] [--urgency low|normal|critical]
///
/// 也支持通过 Socket API 发送：
/// { "type": "notify", "title": "Build Complete", "body": "...", "pane_id": 3 }

/// OSC 通知序列解析
fn parse_osc_notification(osc_data: &[u8]) -> Option<Notification> {
    let text = std::str::from_utf8(osc_data).ok()?;

    // OSC 9: iTerm2 通知
    // \x1b]9;message\x07
    if text.starts_with("9;") {
        return Some(Notification {
            title: "Terminal".into(),
            body: text[2..].into(),
            source: NotificationSource::Terminal,
            ..Default::default()
        });
    }

    // OSC 99: kitty 通知
    // \x1b]99;i=id:d=0:p=body;title\x1b\\
    if text.starts_with("99;") {
        return parse_kitty_notification(&text[3..]);
    }

    // OSC 777: rxvt 通知
    // \x1b]777;notify;title;body\x07
    if text.starts_with("777;notify;") {
        let parts: Vec<&str> = text[11..].splitn(2, ';').collect();
        return Some(Notification {
            title: parts.get(0).unwrap_or(&"").to_string(),
            body: parts.get(1).unwrap_or(&"").to_string(),
            source: NotificationSource::Terminal,
            ..Default::default()
        });
    }

    None
}
```


## 16. SSH 与远程工作区

### 16.1 SSH 客户端架构

```rust
pub struct SshSession {
    /// russh 客户端句柄
    client: russh::client::Handle<SshHandler>,
    /// 远程 PTY channel
    channel: russh::Channel<russh::client::Msg>,
    /// 连接配置
    config: SshConfig,
    /// 端口转发列表
    port_forwards: Vec<PortForward>,
    /// 远程工作目录
    remote_cwd: PathBuf,
}

pub struct SshConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: SshAuth,
    /// 保持连接间隔
    pub keepalive_interval: Duration,
}

pub enum SshAuth {
    Password(String),
    PublicKey { key_path: PathBuf, passphrase: Option<String> },
    Agent, // SSH agent forwarding
}

impl SshSession {
    pub async fn connect(config: SshConfig) -> Result<Self> {
        let ssh_config = russh::client::Config::default();
        let sh = SshHandler;
        let mut session = russh::client::connect(
            Arc::new(ssh_config),
            (config.host.as_str(), config.port),
            sh,
        ).await?;

        // 认证
        match &config.auth {
            SshAuth::PublicKey { key_path, passphrase } => {
                let key = russh_keys::load_secret_key(key_path, passphrase.as_deref())?;
                session.authenticate_publickey(&config.username, Arc::new(key)).await?;
            }
            SshAuth::Password(pass) => {
                session.authenticate_password(&config.username, pass).await?;
            }
            SshAuth::Agent => {
                // 通过 SSH agent
                let mut agent = russh_keys::agent::client::AgentClient::connect_env().await?;
                let identities = agent.request_identities().await?;
                for key in identities {
                    if session.authenticate_publickey_with(&config.username, &key, &mut agent).await? {
                        break;
                    }
                }
            }
        }

        // 打开 PTY channel
        let channel = session.channel_open_session().await?;
        channel.request_pty(
            true, "xterm-256color", 80, 24, 0, 0, &[],
        ).await?;
        channel.request_shell(true).await?;

        Ok(SshSession {
            client: session,
            channel,
            config,
            port_forwards: vec![],
            remote_cwd: PathBuf::from("~"),
        })
    }

    /// 端口转发（本地 → 远程）
    pub async fn forward_port(&mut self, local_port: u16, remote_port: u16) -> Result<()> {
        let forward = PortForward {
            local_port,
            remote_host: "127.0.0.1".into(),
            remote_port,
        };
        // 启动本地监听并转发
        self.start_local_forward(forward.clone()).await?;
        self.port_forwards.push(forward);
        Ok(())
    }

    /// 文件上传（SCP）
    pub async fn upload_file(&self, local_path: &Path, remote_path: &Path) -> Result<()> {
        let data = tokio::fs::read(local_path).await?;
        let channel = self.client.channel_open_session().await?;
        // SCP 协议写入
        let remote_str = remote_path.to_string_lossy();
        channel.exec(true, &format!("scp -t {}", remote_str)).await?;
        // 发送 SCP 头和数据
        let header = format!("C0644 {} {}\n",
            data.len(),
            local_path.file_name().unwrap().to_string_lossy()
        );
        channel.data(header.as_bytes().into()).await?;
        channel.data(data.into()).await?;
        channel.data((&[0u8][..]).into()).await?; // 结束标记
        Ok(())
    }
}
```

---

## 17. 会话持久化

### 17.1 数据模型

```rust
/// 完整会话快照
#[derive(Serialize, Deserialize)]
pub struct SessionSnapshot {
    pub version: u32,
    pub timestamp: DateTime<Utc>,
    pub workspaces: Vec<WorkspaceState>,
    pub active_workspace: u8,
    pub global_settings: SessionSettings,
}

#[derive(Serialize, Deserialize)]
pub struct WorkspaceState {
    pub id: WorkspaceId,
    pub name: String,
    pub tabs: Vec<TabState>,
    pub active_tab: TabId,
}

#[derive(Serialize, Deserialize)]
pub struct TabState {
    pub id: TabId,
    pub title: String,
    pub layout: LayoutNode,
    pub panes: Vec<PaneState>,
}

#[derive(Serialize, Deserialize)]
pub enum PaneState {
    Terminal {
        id: PaneId,
        cwd: PathBuf,
        /// 环境变量（过滤敏感值）
        env: HashMap<String, String>,
        /// scrollback 内容（可选持久化）
        scrollback: Option<Vec<String>>,
        /// Shell 命令历史
        shell_history: Vec<String>,
        /// Agent 会话 ID（用于恢复）
        agent_session: Option<AgentSessionState>,
    },
    Browser {
        id: PaneId,
        url: String,
        history: Vec<String>,
    },
}

#[derive(Serialize, Deserialize)]
pub struct AgentSessionState {
    pub agent_type: AgentType,
    pub session_id: String,
    pub resume_command: String,
}
```

### 17.2 存储位置

```rust
/// 平台特定的数据目录
fn session_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    { dirs::data_local_dir().unwrap().join("ttmux/sessions") }

    #[cfg(target_os = "macos")]
    { dirs::data_dir().unwrap().join("ttmux/sessions") }

    #[cfg(target_os = "linux")]
    { dirs::data_dir().unwrap().join("ttmux/sessions") }
}

/// 会话文件布局
/// sessions/
/// ├── current.json          # 当前活动会话
/// ├── snapshots/
/// │   ├── 2026-05-19T10-30-00.json
/// │   └── 2026-05-18T15-45-22.json
/// └── agents/
///     ├── claude-abc123.json
///     └── codex-def456.json
```

### 17.3 自动保存策略

```rust
pub struct SessionManager {
    /// 自动保存间隔
    auto_save_interval: Duration, // 默认 30s
    /// 最大快照保留数
    max_snapshots: usize, // 默认 20
    /// 是否在退出时保存
    save_on_exit: bool,
    /// 是否在启动时恢复
    restore_on_start: bool,
}

impl SessionManager {
    pub async fn auto_save_loop(&self, state: Arc<RwLock<AppState>>) {
        let mut interval = tokio::time::interval(self.auto_save_interval);
        loop {
            interval.tick().await;
            let snapshot = {
                let state = state.read().await;
                state.create_snapshot()
            };
            if let Err(e) = self.save_snapshot(&snapshot).await {
                log::warn!("Auto-save failed: {}", e);
            }
        }
    }

    /// 恢复会话（带 Agent 恢复）
    pub async fn restore(&self) -> Result<SessionSnapshot> {
        let path = session_dir().join("current.json");
        let data = tokio::fs::read_to_string(&path).await?;
        let snapshot: SessionSnapshot = serde_json::from_str(&data)?;
        Ok(snapshot)
    }

    /// 恢复 Agent 会话
    pub async fn resume_agents(&self, snapshot: &SessionSnapshot) -> Vec<AgentResumeAction> {
        let mut actions = vec![];
        for ws in &snapshot.workspaces {
            for tab in &ws.tabs {
                for pane in &tab.panes {
                    if let PaneState::Terminal { agent_session: Some(agent), cwd, .. } = pane {
                        actions.push(AgentResumeAction {
                            cwd: cwd.clone(),
                            command: agent.resume_command.clone(),
                            agent_type: agent.agent_type.clone(),
                        });
                    }
                }
            }
        }
        actions
    }
}
```

---

## 18. 配置系统

### 18.1 配置文件格式

```toml
# ~/.config/ttmux/config.toml (Linux/macOS)
# %APPDATA%/ttmux/config.toml (Windows)

[general]
# 启动时恢复上次会话
restore_session = true
# 自动保存间隔 (秒)
auto_save_interval = 30
# 默认 shell
shell = "pwsh"  # Windows: "pwsh", Linux/Mac: auto-detect

[appearance]
# 主题
theme = "catppuccin-mocha"
# 标签栏位置
tab_bar_position = "left"   # left | right | hidden
# 标签栏宽度 (px)
tab_bar_width = 220
# 窗口透明度 (0.0 - 1.0)
opacity = 1.0
# 窗口装饰
window_decorations = "native"  # native | none | custom

[font]
family = "JetBrains Mono"
size = 14.0
bold_family = ""           # 留空则使用主字体的粗体变体
italic_family = ""
ligatures = true
# 行距倍数
line_height = 1.2
# 字间距 (px)
letter_spacing = 0.0

[colors]
# 内置主题名或自定义颜色
foreground = "#cdd6f4"
background = "#1e1e2e"
cursor = "#f5e0dc"
selection_bg = "#45475a"
selection_fg = "#cdd6f4"

# ANSI 16 色
[colors.ansi]
black = "#45475a"
red = "#f38ba8"
green = "#a6e3a1"
yellow = "#f9e2af"
blue = "#89b4fa"
magenta = "#f5c2e7"
cyan = "#94e2d5"
white = "#bac2de"
bright_black = "#585b70"
bright_red = "#f38ba8"
bright_green = "#a6e3a1"
bright_yellow = "#f9e2af"
bright_blue = "#89b4fa"
bright_magenta = "#f5c2e7"
bright_cyan = "#94e2d5"
bright_white = "#a6adc8"

[terminal]
scrollback_lines = 10000
cursor_style = "block"        # block | underline | bar
cursor_blink = true
cursor_blink_interval = 500   # ms
mouse_reporting = true
clipboard_access = true

[notifications]
enabled = true
sound = true
# 通知触发的最小空闲时间 (秒)
# 只有用户离开该 pane 超过此时间，才触发通知
idle_threshold = 5
# 系统通知 (toast)
system_notifications = true
# 通知过滤规则
[[notifications.rules]]
pattern = "error|Error|ERROR"
urgency = "critical"

[[notifications.rules]]
pattern = "warning|Warning"
urgency = "normal"

[keybindings]
# 格式: "modifier+key" = "action"
"ctrl+shift+d" = "split_vertical"
"ctrl+shift+e" = "split_horizontal"
"alt+left" = "focus_left"
"alt+right" = "focus_right"
"alt+up" = "focus_up"
"alt+down" = "focus_down"
"ctrl+shift+t" = "new_tab"
"ctrl+shift+w" = "close_tab"
"ctrl+shift+u" = "jump_to_notification"
"ctrl+shift+c" = "copy"
"ctrl+shift+v" = "paste"
"ctrl+1" = "workspace_1"
"ctrl+2" = "workspace_2"

[ssh]
keepalive_interval = 60  # 秒
# SSH config 文件路径
config_path = "~/.ssh/config"

[file_tree]
# 文件引用格式 (双击/拖拽到终端时)
# 可选: "relative" | "at_mention" | "absolute" | "quoted" | "markdown"
reference_format = "relative"
# 双击行为: "reference" (插入路径到终端) | "preview" (打开代码预览) | "diff" (打开diff)
double_click_action = "reference"
# 是否显示隐藏文件
show_hidden = false
# 是否显示 .gitignore 中的文件
show_ignored = false

[browser]
# 默认搜索引擎
search_engine = "https://www.google.com/search?q={}"
# 开发者工具快捷键
devtools_key = "f12"
# 自动刷新
auto_refresh = true
# 刷新防抖间隔 (ms)
refresh_debounce = 300
```

### 18.2 配置热重载

```rust
pub struct ConfigWatcher {
    watcher: notify::RecommendedWatcher,
    config_path: PathBuf,
}

impl ConfigWatcher {
    pub fn new(config_path: PathBuf, tx: mpsc::Sender<AppEvent>) -> Result<Self> {
        let path = config_path.clone();
        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                if event.kind.is_modify() {
                    if let Ok(new_config) = Config::load_from_file(&path) {
                        let _ = tx.blocking_send(AppEvent::ConfigReloaded(new_config));
                    }
                }
            }
        })?;
        watcher.watch(&config_path, RecursiveMode::NonRecursive)?;
        Ok(Self { watcher, config_path })
    }
}

/// 配置变更的增量应用（不重启）
impl App {
    pub fn apply_config_change(&mut self, old: &Config, new: &Config) {
        // 字体变更 → 重建字体系统和 Atlas
        if old.font != new.font {
            self.font_system.reload(&new.font);
            self.renderer.invalidate_atlas();
        }
        // 颜色变更 → 重绘
        if old.colors != new.colors {
            self.renderer.update_palette(&new.colors);
            self.mark_all_dirty();
        }
        // 快捷键变更 → 重建绑定表
        if old.keybindings != new.keybindings {
            self.input_handler.rebuild_keybindings(&new.keybindings);
        }
        // 标签栏宽度 → 重新布局
        if old.appearance.tab_bar_width != new.appearance.tab_bar_width {
            self.recalculate_layout();
        }
    }
}
```

### 18.3 项目级配置

```json
// 项目根目录下的 ttmux.json
{
  "actions": [
    {
      "name": "Dev Server",
      "command": "npm run dev",
      "key": "ctrl+shift+1"
    },
    {
      "name": "Run Tests",
      "command": "cargo test",
      "key": "ctrl+shift+2"
    }
  ],
  "agents": {
    "claude": {
      "auto_resume": true,
      "resume_command": "claude --resume"
    }
  },
  "browser": {
    "start_url": "http://localhost:3000"
  }
}
```

---

## 19. CLI 与 Socket API

### 19.1 IPC 传输层

```rust
/// 平台自适应 IPC
pub enum IpcTransport {
    #[cfg(unix)]
    UnixSocket(PathBuf),      // /tmp/ttmux-{uid}.sock
    #[cfg(windows)]
    NamedPipe(String),        // \\.\pipe\ttmux-{session_id}
}

/// IPC 消息协议（JSON over length-prefixed frames）
/// Frame: [4 bytes length (LE)] [JSON payload]
pub struct IpcMessage {
    pub id: u64,
    pub method: String,
    pub params: serde_json::Value,
}

pub struct IpcResponse {
    pub id: u64,
    pub result: Option<serde_json::Value>,
    pub error: Option<IpcError>,
}
```

### 19.2 Socket API 方法

```rust
/// 所有可用的 API 方法
pub enum ApiMethod {
    // 窗口/工作区
    ListWorkspaces,
    SwitchWorkspace { id: u8 },
    CreateWorkspace { name: String },

    // 标签
    ListTabs,
    CreateTab { workspace: Option<u8> },
    CloseTab { id: TabId },
    FocusTab { id: TabId },

    // Pane
    ListPanes,
    CreatePane { tab: TabId, direction: SplitDirection },
    ClosePane { id: PaneId },
    FocusPane { id: PaneId },
    SendKeys { pane: PaneId, keys: String },
    GetPaneContent { pane: PaneId, lines: Option<usize> },

    // 浏览器
    OpenBrowser { url: String, pane: Option<PaneId> },
    BrowserEval { pane: PaneId, script: String },
    BrowserNavigate { pane: PaneId, url: String },

    // 通知
    Notify { title: String, body: String, urgency: Option<String> },
    ListNotifications,
    DismissNotification { id: NotificationId },

    // Agent
    ListAgents,
    LaunchAgent { agent_type: String, args: Vec<String> },
    ResumeAgent { session_id: String },

    // 会话
    SaveSession,
    ListSessions,
    RestoreSession { id: String },

    // 系统
    GetConfig,
    SetConfig { key: String, value: serde_json::Value },
    GetVersion,
}
```

### 19.3 CLI 工具设计

```rust
/// ttmux-cli 命令结构
#[derive(clap::Parser)]
#[command(name = "ttmux", about = "Terminal multiplexer for AI coding agents")]
pub enum Cli {
    /// 创建新标签
    #[command(name = "new-tab")]
    NewTab {
        #[arg(short, long)]
        workspace: Option<u8>,
        #[arg(short, long)]
        command: Option<String>,
    },

    /// 分屏
    Split {
        #[arg(value_enum)]
        direction: SplitDirection,
        #[arg(short, long)]
        command: Option<String>,
    },

    /// 发送按键
    #[command(name = "send-keys")]
    SendKeys {
        #[arg(short, long)]
        pane: Option<PaneId>,
        keys: String,
    },

    /// 发送通知
    Notify {
        #[arg(short, long)]
        title: Option<String>,
        #[arg(short, long)]
        body: Option<String>,
        #[arg(short, long, default_value = "normal")]
        urgency: String,
    },

    /// SSH 连接（创建远程工作区）
    Ssh {
        destination: String,  // user@host
        #[arg(short, long)]
        port: Option<u16>,
    },

    /// Claude Teams 模式
    #[command(name = "claude-teams")]
    ClaudeTeams {
        #[arg(short, long, default_value = "3")]
        workers: u8,
    },

    /// Agent hooks 配置
    Hooks {
        #[command(subcommand)]
        action: HooksAction,
    },

    /// 打开浏览器 pane
    Browse {
        url: String,
    },
}
```

---

## 20. 平台抽象层

### 20.1 平台差异表

| 功能 | Windows | Linux | macOS |
|------|---------|-------|-------|
| PTY | ConPTY | posix_openpt | posix_openpt |
| GPU | DirectX 12 / Vulkan | Vulkan / OpenGL | Metal |
| 窗口 | Win32 (via winit) | X11/Wayland (via winit) | Cocoa (via winit) |
| 系统通知 | Windows Toast | libnotify/D-Bus | NSUserNotification |
| 剪贴板 | Win32 clipboard | X11 selection / Wayland | NSPasteboard |
| IPC | Named Pipe | Unix Domain Socket | Unix Domain Socket |
| 字体发现 | DirectWrite | fontconfig | Core Text |
| IME | TSF/IMM32 | IBus/Fcitx (via winit) | NSTextInputClient |
| Shell 默认 | pwsh / cmd | $SHELL / bash | $SHELL / zsh |
| 文件监控 | ReadDirectoryChanges | inotify | FSEvents |

### 20.2 平台 Trait 定义

```rust
/// 系统通知抽象
pub trait SystemNotifier: Send + Sync {
    fn show_notification(&self, title: &str, body: &str, urgency: Urgency) -> Result<()>;
    fn supports_actions(&self) -> bool;
}

#[cfg(target_os = "windows")]
pub struct WindowsNotifier;

#[cfg(target_os = "windows")]
impl SystemNotifier for WindowsNotifier {
    fn show_notification(&self, title: &str, body: &str, _urgency: Urgency) -> Result<()> {
        // Windows Toast Notification via windows-rs
        use windows::UI::Notifications::*;
        let toast = ToastNotification::CreateToastNotification(/* XML template */)?;
        let notifier = ToastNotificationManager::CreateToastNotifierWithId("ttmux")?;
        notifier.Show(&toast)?;
        Ok(())
    }

    fn supports_actions(&self) -> bool { true }
}

/// 剪贴板抽象
pub trait Clipboard: Send + Sync {
    fn get_text(&self) -> Result<String>;
    fn set_text(&self, text: &str) -> Result<()>;
}

/// 字体发现抽象
pub trait FontDiscovery: Send + Sync {
    fn find_font(&self, family: &str, style: FontStyle) -> Option<PathBuf>;
    fn list_families(&self) -> Vec<String>;
    fn system_monospace(&self) -> String;
}
```

---

## 21. 性能目标与优化策略

### 21.1 性能指标

| 指标 | 目标 | 测量方法 |
|------|------|---------|
| 启动时间 | < 300ms | 冷启动到首帧可见 |
| 输入延迟 | < 16ms | 按键到 PTY 写入（一帧内响应） |
| 渲染帧率 | 60fps (VSync) | 连续输出时无掉帧 |
| 渲染 CPU | < 2ms/帧 | 稳态时单帧 CPU 耗时 |
| 吞吐量 | > 200 MB/s | cat large_file 测试 |
| 内存基线 | < 80 MB | 单标签单终端 |
| 每终端内存 | < 25 MB | scrollback 10000 行 |
| GPU 占用 | < 5% | 静态画面 |
| 二进制大小 | 功能完整优先 | 不含系统 WebView runtime |

### 21.2 关键优化

#### 吞吐量优化

```rust
/// 批量处理 PTY 输出，避免每字节触发一次解析
pub struct OutputProcessor {
    /// 累积缓冲区
    buffer: Vec<u8>,
    /// 批处理阈值
    batch_threshold: usize,    // 64KB
    /// 最大帧间隔
    max_frame_delay: Duration, // 8ms (~120fps check rate)
}

impl OutputProcessor {
    /// 收到 PTY 数据后不立即解析，而是累积
    pub fn feed(&mut self, data: &[u8]) {
        self.buffer.extend_from_slice(data);
    }

    /// 每帧开始时批量处理所有累积数据
    pub fn flush(&mut self, terminal: &mut Terminal) {
        if self.buffer.is_empty() { return; }
        terminal.process_bytes(&self.buffer);
        self.buffer.clear();
    }
}
```

#### 渲染优化：脏区域追踪

```rust
pub struct DirtyTracker {
    /// 位图：每一行是否脏
    dirty_lines: BitVec,
    /// 是否整屏脏（resize 后）
    full_dirty: bool,
    /// 脏区域计数
    dirty_count: usize,
}

impl DirtyTracker {
    pub fn mark_line(&mut self, line: usize) {
        if !self.dirty_lines[line] {
            self.dirty_lines.set(line, true);
            self.dirty_count += 1;
        }
    }

    pub fn is_dirty(&self) -> bool {
        self.full_dirty || self.dirty_count > 0
    }

    /// 只重建脏行的实例数据
    pub fn dirty_line_iter(&self) -> impl Iterator<Item = usize> + '_ {
        self.dirty_lines.iter_ones()
    }

    pub fn clear(&mut self) {
        self.dirty_lines.fill(false);
        self.dirty_count = 0;
        self.full_dirty = false;
    }
}
```

#### 内存优化：紧凑 Cell 表示

```rust
/// 紧凑 Cell：20 bytes
#[repr(C)]
pub struct CompactCell {
    /// 字符内容 (支持最多 4 bytes UTF-8，更长的用间接引用)
    content: [u8; 4],
    /// 内容长度 (0-4, 255 表示间接引用)
    content_len: u8,
    /// 前景色
    fg: PackedColor,
    /// 背景色
    bg: PackedColor,
    /// 属性位标志
    attrs: u16,
    /// 字符宽度 (1 or 2)
    width: u8,
}

/// 安全的紧凑颜色表示 (4 bytes, 无 UB)
#[repr(u8)]
#[derive(Copy, Clone)]
pub enum PackedColor {
    /// 默认前景/背景
    Default = 0,
    /// 256 色索引
    Indexed(u8) = 1,
    /// TrueColor RGB
    Rgb(u8, u8, u8) = 2,
}
```

---

## 22. 测试策略

### 22.1 测试金字塔

```
                    ┌───────────┐
                    │   E2E     │  5%   (Playwright/实际程序兼容性)
                   ┌┴───────────┴┐
                   │ Integration │  25%  (模块间交互、IPC)
                  ┌┴─────────────┴┐
                  │   Unit Tests   │  70%  (纯逻辑、解析器、数据结构)
                  └────────────────┘
```

### 22.2 单元测试重点

```rust
#[cfg(test)]
mod tests {
    use super::*;

    /// VT 解析器测试 - 使用 vttest 标准测试序列
    #[test]
    fn test_csi_cursor_movement() {
        let mut terminal = Terminal::new(80, 24);
        terminal.process_bytes(b"\x1b[5;10H"); // 移动到第5行第10列
        assert_eq!(terminal.cursor_pos(), (4, 9)); // 0-indexed
    }

    #[test]
    fn test_sgr_truecolor() {
        let mut terminal = Terminal::new(80, 24);
        terminal.process_bytes(b"\x1b[38;2;255;128;0mHello");
        let cell = terminal.cell_at(0, 0);
        assert_eq!(cell.fg, Color::Rgb(255, 128, 0));
        assert_eq!(cell.content, "H");
    }

    #[test]
    fn test_scrollback() {
        let mut terminal = Terminal::new(80, 5); // 5 行高
        for i in 0..10 {
            terminal.process_bytes(format!("Line {}\n", i).as_bytes());
        }
        assert_eq!(terminal.scrollback_len(), 5);
    }

    #[test]
    fn test_alternate_screen() {
        let mut terminal = Terminal::new(80, 24);
        terminal.process_bytes(b"Hello Main");
        terminal.process_bytes(b"\x1b[?1049h"); // 进入备用屏幕
        terminal.process_bytes(b"Hello Alt");
        assert_eq!(terminal.cell_at(0, 0).content, "H"); // Alt screen
        terminal.process_bytes(b"\x1b[?1049l"); // 退出备用屏幕
        assert_eq!(terminal.cell_at(0, 0).content, "H"); // Main screen restored
    }

    /// 通知解析测试
    #[test]
    fn test_osc_9_notification() {
        let result = parse_osc_notification(b"9;Build complete!");
        assert!(result.is_some());
        let notif = result.unwrap();
        assert_eq!(notif.body, "Build complete!");
    }

    /// 布局系统测试
    #[test]
    fn test_split_layout() {
        let mut layout = LayoutNode::Leaf(PaneId(1));
        layout.split_pane(PaneId(1), PaneId(2), SplitDirection::Vertical);

        let rects = layout.compute_rects(Rect { x: 0.0, y: 0.0, width: 800.0, height: 600.0 });
        assert_eq!(rects.len(), 2);
        assert_eq!(rects[0].1.width, 400.0);
        assert_eq!(rects[1].1.width, 400.0);
    }
}
```

### 22.3 集成测试

```rust
/// 测试完整的 PTY → Terminal → 渲染 流程
#[tokio::test]
async fn test_pty_to_terminal_flow() {
    let config = PtyConfig {
        shell: PathBuf::from(if cfg!(windows) { "cmd.exe" } else { "/bin/sh" }),
        args: vec!["-c".into(), "echo hello".into()],
        ..Default::default()
    };
    let mut pty = create_pty(&config).unwrap();
    let mut terminal = Terminal::new(80, 24);

    let mut buf = vec![0u8; 4096];
    let n = pty.read(&mut buf).unwrap();
    terminal.process_bytes(&buf[..n]);

    // 验证 "hello" 出现在终端中
    let line = terminal.line_text(0);
    assert!(line.contains("hello"));
}

/// 测试 Socket API 端到端
#[tokio::test]
async fn test_ipc_create_tab() {
    let (server, client) = create_test_ipc_pair().await;

    let response = client.call("create_tab", json!({"workspace": 1})).await.unwrap();
    assert!(response["tab_id"].is_number());

    let tabs = client.call("list_tabs", json!({})).await.unwrap();
    assert!(tabs["tabs"].as_array().unwrap().len() >= 1);
}
```

### 22.4 兼容性测试（E2E）

```rust
/// 使用实际程序进行兼容性测试
/// 这些测试需要手动运行或在 CI 中配置
#[cfg(feature = "e2e")]
mod e2e {
    /// 测试 vim 基本操作
    #[test]
    fn test_vim_compatibility() {
        let mut harness = TerminalHarness::new();
        harness.spawn("vim", &["--clean"]);
        harness.wait_for_content("~"); // vim 空行标记
        harness.send_keys("ihello\x1b"); // 插入模式输入后 ESC
        harness.send_keys(":wq test.txt\n");
        harness.wait_for_exit();
        assert!(Path::new("test.txt").exists());
    }

    /// 测试 tmux 嵌套
    #[test]
    fn test_tmux_nested() {
        let mut harness = TerminalHarness::new();
        harness.spawn("tmux", &["new-session", "-d", "-s", "test"]);
        harness.spawn("tmux", &["attach", "-t", "test"]);
        harness.wait_for_content("[0]"); // tmux 状态栏
        harness.send_keys("echo works\n");
        harness.wait_for_content("works");
    }
}
```

### 22.5 性能基准测试

```rust
use criterion::{criterion_group, criterion_main, Criterion};

fn bench_vt_parser(c: &mut Criterion) {
    let data = include_bytes!("../fixtures/large_output.bin"); // 预录制终端输出

    c.bench_function("parse_1mb_output", |b| {
        b.iter(|| {
            let mut terminal = Terminal::new(80, 24);
            terminal.process_bytes(data);
        });
    });
}

fn bench_render_frame(c: &mut Criterion) {
    let terminal = create_filled_terminal(80, 24);

    c.bench_function("build_instances_80x24", |b| {
        b.iter(|| {
            let instances = build_glyph_instances(&terminal);
            assert!(!instances.is_empty());
        });
    });
}

fn bench_grid_scroll(c: &mut Criterion) {
    c.bench_function("scroll_10000_lines", |b| {
        b.iter(|| {
            let mut terminal = Terminal::new(80, 24);
            for _ in 0..10000 {
                terminal.process_bytes(b"a long line of text that fills the terminal width\n");
            }
        });
    });
}

criterion_group!(benches, bench_vt_parser, bench_render_frame, bench_grid_scroll);
criterion_main!(benches);
```

---

## 23. 实现顺序

### Phase 0: 项目脚手架

```
目标: 可编译的空壳 + CI/CD
产出:
├── Cargo workspace 配置
├── 各 crate 空实现 + pub 接口定义
├── GitHub Actions CI (build + test + clippy)
├── README + LICENSE (MIT/Apache-2.0 dual)
└── 基本 winit 窗口 + wgpu 三角形
```

### Phase 1: 核心终端

```
目标: 能跑 shell 的基础终端
产出:
├── VT 解析器（覆盖 P0 序列）
├── Grid + Cell 数据结构
├── ConPTY (Windows) + Unix PTY 实现
├── GPU 字形渲染管线（单色/无连字）
├── 字体加载 + FreeType 光栅化
├── Atlas 管理（2048x2048）
├── 基本键盘输入 → PTY 编码
├── Shell 交互可用 (cmd/pwsh/bash/zsh)
└── 兼容测试: vim, htop, git log
```

**里程碑验收标准:**
- [ ] `cat /dev/urandom | xxd` 不崩溃，吞吐 > 100 MB/s
- [ ] vim 可正常编辑保存
- [ ] htop 显示正确（颜色、树状图）
- [ ] 中文/日文输入法可用

### Phase 2: 分屏与标签 + 智能粘贴

```
目标: 多 pane/tab 管理 + AI 友好的输入能力
产出:
├── 二叉树布局引擎
├── 水平/垂直分屏 + 拖拽调整
├── 垂直标签栏 UI
├── 焦点导航 (方向键切换)
├── 标签栏元数据（标题、CWD）
├── 工作区切换 (1-8)
├── 快捷键系统
├── 分屏边框渲染
├── 智能粘贴：截图 → 保存 PNG → 粘贴路径
├── 智能粘贴：文件复制/拖拽 → 粘贴路径
└── 截图临时文件管理
```

**里程碑验收标准:**
- [ ] 8 个 pane 同时运行无性能下降
- [ ] 分屏比例可拖拽调整
- [ ] 快捷键可自定义
- [ ] 截图粘贴到终端后 Agent 可读取图片路径
- [ ] 从文件管理器拖拽文件到终端粘贴为路径

### Phase 3: 文件树 + Diff 预览 + 代码预览

```
目标: AI coding 审阅能力
产出:
├── 文件树面板 (fs watcher + git status 着色)
├── Diff 面板 (Side-by-Side + Inline 模式)
├── 代码预览面板 (tree-sitter 语法高亮)
├── 行内差异高亮 (word-level diff)
├── Hunk 导航 (Prev/Next)
├── 文件树 → Diff/Preview 联动
├── Agent 文件修改 → 自动展示 diff
├── 搜索 (文件内 + 文件名模糊)
└── 大文件视口高亮策略
```

**里程碑验收标准:**
- [ ] Agent 修改文件后，文件树自动标记变更
- [ ] Diff 面板正确显示 Side-by-Side 对比
- [ ] 代码预览支持 Rust/TS/Python/Go 语法高亮
- [ ] 10000 行文件打开无卡顿

### Phase 4: 通知系统 + Agent 集成

```
目标: AI Agent 友好的通知体验
产出:
├── OSC 9/99/777 通知解析
├── 系统通知 (Toast) 发送
├── 标签栏蓝圈指示器
├── 通知面板 UI
├── Agent 类型检测
├── ttmux notify CLI 命令
├── 元数据采集 (git branch, ports)
├── OSC 7 工作目录追踪
└── Shell 集成标记 (OSC 133)
```

**里程碑验收标准:**
- [ ] Claude Code 运行时通知正常触发
- [ ] 标签栏显示 git branch
- [ ] 通知面板可浏览历史

### Phase 5: 会话持久化 + 配置

```
目标: 关闭重开后恢复完整状态
产出:
├── 配置文件系统 (TOML)
├── 配置热重载
├── 会话快照保存/恢复
├── Agent 会话恢复
├── Scrollback 持久化（可选）
├── 项目级配置 (ttmux.json)
└── 颜色主题系统
```

**里程碑验收标准:**
- [ ] 关闭后重开，布局和 CWD 完全恢复
- [ ] Agent session 可自动 resume
- [ ] 主题切换即时生效

### Phase 6: 浏览器预览 + SSH

```
目标: 前端预览 + 远程开发能力
产出:
├── wry WebView 嵌入（前端预览 pane）
├── 自动刷新 (文件变更 → reload)
├── HMR 感知（Vite/Webpack dev server）
├── Console 输出转发到通知
├── 多视口预览 (mobile/desktop)
├── JS 桥接 API (eval, querySelector, click, fill)
├── SSH 客户端 (russh)
├── SSH 工作区创建
├── 端口转发
├── 文件上传 (SCP/拖拽)
├── Socket API 服务端
├── ttmux CLI 工具
└── Claude Teams 模式
```

**里程碑验收标准:**
- [ ] 浏览器 pane 实时预览 localhost 前端页面
- [ ] 修改 CSS/JSX 后页面自动刷新
- [ ] SSH 远程终端与本地体验一致
- [ ] CLI 可编程控制所有功能

### Phase 7: 打磨与发布

```
目标: 生产就绪
产出:
├── 性能优化（达标所有指标）
├── 连字 (ligature) 支持
├── 图形协议 (Sixel, P2)
├── 安装包 (MSI/dmg/deb/AppImage)
├── 自动更新机制
├── 文档网站
├── 贡献指南
└── Beta 测试反馈修复
```

---

## 24. 依赖清单

### 24.1 核心依赖

| Crate | 用途 | 版本策略 |
|-------|------|---------|
| `wgpu` | GPU 渲染 | 最新稳定版 |
| `winit` | 窗口管理 + 事件循环 | 最新稳定版 |
| `tokio` | 异步运行时 | 1.x |
| `freetype-rs` | 字体光栅化 | 最新 |
| `harfbuzz_rs` | 文本 shaping | 最新 |
| `unicode-width` | 字符宽度判断 | 0.2.x |
| `bitflags` | Cell 属性位标志 | 2.x |
| `serde` + `serde_json` | 序列化 | 1.x |
| `toml` | 配置文件解析 | 0.8.x |
| `clap` | CLI 参数解析 | 4.x |
| `log` + `env_logger` | 日志 | 最新 |
| `thiserror` / `anyhow` | 错误处理 | 最新 |
| `notify` | 文件系统监控 | 6.x |
| `dirs` | 平台路径 | 5.x |
| `tree-sitter` | 语法高亮 + 代码分析 | 最新 |
| `similar` | Diff 算法（行级 + 词级） | 2.x |
| `chrono` | 时间戳（截图命名等） | 0.4.x |
| `image` | 图片格式处理（截图保存） | 0.25.x |
| `arboard` | 跨平台剪贴板（文本基础） | 3.x |
| `git2` | Git 操作（status/diff/log，替代 git 子进程） | 0.19.x |
| `ignore` | .gitignore 规则匹配（文件树过滤） | 0.4.x |

### 24.2 平台特定依赖

| Crate | 平台 | 用途 |
|-------|------|------|
| `windows` | Windows | Win32/COM API 绑定 |
| `nix` | Unix | POSIX API |
| `wry` | 全平台 | WebView 嵌入 |
| `russh` | 全平台 | SSH 客户端 |
| `russh-keys` | 全平台 | SSH 密钥管理 |

### 24.3 开发/测试依赖

| Crate | 用途 |
|-------|------|
| `criterion` | 性能基准测试 |
| `proptest` | 属性测试（模糊测试 VT 解析器）|
| `insta` | 快照测试 |
| `tempfile` | 临时文件/目录 |
| `mockall` | Mock 生成 |

---

## 25. 构建与分发

### 25.1 构建配置

```toml
# Cargo.toml (workspace root)
[workspace]
resolver = "2"
members = [
    "crates/ttmux-core",
    "crates/ttmux-terminal",
    "crates/ttmux-pty",
    "crates/ttmux-render",
    "crates/ttmux-font",
    "crates/ttmux-ui",
    "crates/ttmux-input",
    "crates/ttmux-paste",
    "crates/ttmux-filetree",
    "crates/ttmux-diff",
    "crates/ttmux-preview",
    "crates/ttmux-browser",
    "crates/ttmux-ssh",
    "crates/ttmux-session",
    "crates/ttmux-config",
    "crates/ttmux-notify",
    "crates/ttmux-ipc",
    "crates/ttmux-cli",
]

[workspace.dependencies]
wgpu = "24"
winit = "0.30"
tokio = { version = "1", features = ["full"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
log = "0.4"
thiserror = "2"
anyhow = "1"

[profile.release]
opt-level = 3
lto = "thin"
strip = true
codegen-units = 1
panic = "abort"

[profile.release-debug]
inherits = "release"
debug = true
strip = false
```

### 25.2 CI/CD Pipeline

```yaml
# .github/workflows/ci.yml
name: CI

on: [push, pull_request]

jobs:
  test:
    strategy:
      matrix:
        os: [windows-latest, ubuntu-latest, macos-latest]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
      - uses: Swatinem/rust-cache@v2
      - run: cargo test --workspace
      - run: cargo clippy --workspace -- -D warnings
      - run: cargo fmt --check

  build:
    needs: test
    strategy:
      matrix:
        include:
          - os: windows-latest
            target: x86_64-pc-windows-msvc
            artifact: ttmux.exe
          - os: ubuntu-latest
            target: x86_64-unknown-linux-gnu
            artifact: ttmux
          - os: macos-latest
            target: aarch64-apple-darwin
            artifact: ttmux
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
        with:
          targets: ${{ matrix.target }}
      - run: cargo build --release --target ${{ matrix.target }}
      - uses: actions/upload-artifact@v4
        with:
          name: ttmux-${{ matrix.target }}
          path: target/${{ matrix.target }}/release/${{ matrix.artifact }}

  benchmark:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
      - run: cargo bench --workspace
```

### 25.3 分发格式

| 平台 | 格式 | 工具 |
|------|------|------|
| Windows | MSI + portable ZIP | WiX Toolset |
| Windows | winget manifest | 手动提交 |
| macOS | DMG + Homebrew cask | create-dmg |
| Linux | AppImage + deb + rpm | cargo-deb, AppImage |
| Linux | Flatpak | flatpak-builder |
| 全平台 | cargo install | crates.io |

---

## 26. 风险评估

### 26.1 技术风险

| 风险 | 概率 | 影响 | 缓解措施 |
|------|------|------|---------|
| VT 解析器兼容性不足 | 高 | 高 | 使用 vttest 标准测试套件；参考 Alacritty/WezTerm 的解析逻辑 |
| Windows ConPTY bug | 中 | 中 | 跟踪 microsoft/terminal issues；实现 workaround 表 |
| wgpu 在某些 GPU 上崩溃 | 中 | 高 | 支持 fallback 到 OpenGL (glow)；收集 GPU 兼容性报告 |
| 字体渲染质量不如原生 | 中 | 中 | 参考 cosmic-text 的处理；Windows 上可选 DirectWrite 后端 |
| IME 支持不完善 | 中 | 高 | 依赖 winit 的 IME 支持；CJK 市场可能需要额外投入 |
| WebView 嵌入与 wgpu 冲突 | 低 | 高 | 使用独立窗口或离屏渲染；测试 wry + wgpu 共存 |
| SSH 协议兼容性 | 低 | 中 | russh 库较成熟；fallback 到调用系统 ssh 命令 |

### 26.2 实现策略

| 注意事项 | 策略 |
|---------|------|
| 终端协议兼容性 | 用 vttest 标准测试；参考 Alacritty 和 WezTerm 的边界处理 |
| Windows 首要平台 | 首先确保 Windows 完全可用；Linux/macOS 随后跟进 |
| wgpu + WebView 共存 | Phase 0 必须做技术 spike 验证可行性 |
| 架构解耦 | crate 边界清晰，任意模块可独立重写而不影响其他 |

---

## 27. 崩溃恢复与容错

### 27.1 GPU 设备丢失恢复

Windows 上 GPU 驱动更新、显示器休眠唤醒、RDP 连接断开时，wgpu surface 会丢失。

```rust
impl Renderer {
    pub fn handle_surface_error(&mut self, error: wgpu::SurfaceError) {
        match error {
            wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated => {
                // 重新配置 surface（不丢失终端状态）
                self.surface.configure(&self.device, &self.config);
                self.invalidate_atlas(); // 重建字形纹理
                log::warn!("GPU surface lost, reconfigured");
            }
            wgpu::SurfaceError::OutOfMemory => {
                // 缩小 Atlas，释放非活动 pane 的 GPU 资源
                self.atlas.shrink_to_fit();
                self.evict_inactive_pane_resources();
                log::error!("GPU OOM, evicting resources");
            }
            wgpu::SurfaceError::Timeout => {
                // 跳过这一帧，不崩溃
                log::debug!("Frame timeout, skipping");
            }
        }
    }

    /// GPU 完全不可用时的回退策略
    pub fn fallback_to_software(&mut self) -> Result<()> {
        // 使用 wgpu::Backends::GL 作为回退
        // 或纯 CPU softbuffer 渲染（极端情况）
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::GL,
            ..Default::default()
        });
        // 重建管线...
        Ok(())
    }
}
```

### 27.2 进程崩溃保护

```rust
/// 崩溃前自动保存会话
pub fn setup_panic_handler(session_manager: Arc<SessionManager>) {
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        // 紧急保存当前会话状态
        if let Ok(snapshot) = session_manager.create_emergency_snapshot() {
            let path = session_dir().join("crash-recovery.json");
            let _ = std::fs::write(&path, serde_json::to_string(&snapshot).unwrap_or_default());
            eprintln!("[ttmux] Session saved to {:?} before crash", path);
        }
        default_hook(info);
    }));
}

/// 启动时检测崩溃恢复文件
pub fn check_crash_recovery() -> Option<SessionSnapshot> {
    let path = session_dir().join("crash-recovery.json");
    if path.exists() {
        let data = std::fs::read_to_string(&path).ok()?;
        let snapshot: SessionSnapshot = serde_json::from_str(&data).ok()?;
        std::fs::remove_file(&path).ok(); // 使用后删除
        Some(snapshot)
    } else {
        None
    }
}
```

---

## 28. 无障碍（Accessibility）

### 28.1 设计原则

| 要求 | 实现策略 |
|------|---------|
| 键盘完全可达 | 所有 UI 面板均可通过快捷键/Tab 导航访问 |
| 高对比度模式 | 检测系统 high-contrast 设置，提供专用主题 |
| 减少动画 | 检测 `prefers-reduced-motion`，禁用非必要动画 |
| 屏幕阅读器 | 预留 MSAA/UIA (Windows) 和 AT-SPI (Linux) 接口 |
| 可调字号 | 终端和 UI 字号均可独立配置，支持热键缩放 |

### 28.2 键盘导航

```rust
/// 面板焦点轮转顺序
pub enum FocusTarget {
    FileTree,
    TerminalPane(PaneId),
    DiffPane,
    CodePreview,
    BrowserPane,
    NotificationPanel,
    TabBar,
}

/// Ctrl+Tab 或自定义键在面板间循环
pub fn cycle_focus(current: FocusTarget, direction: CycleDirection) -> FocusTarget { ... }
```

### 28.3 系统偏好检测

```rust
/// 检测系统级无障碍设置
pub struct AccessibilitySettings {
    pub high_contrast: bool,
    pub reduced_motion: bool,
    pub screen_reader_active: bool,
}

#[cfg(target_os = "windows")]
pub fn detect_accessibility() -> AccessibilitySettings {
    // SystemParametersInfoW(SPI_GETHIGHCONTRAST, ...)
    // SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, ...)
    todo!()
}
```

---

## 29. 内存管理

### 29.1 Scrollback 淘汰

```rust
pub struct ScrollbackConfig {
    /// 最大行数 (默认 10000)
    pub max_lines: usize,
    /// 内存压力时缩减到
    pub pressure_lines: usize, // 默认 2000
}

impl Grid {
    /// 当 scrollback 超过限制时淘汰最早的行
    pub fn evict_scrollback(&mut self) {
        while self.scrollback.len() > self.config.max_lines {
            self.scrollback.pop_front();
        }
    }

    /// 系统内存压力回调
    pub fn on_memory_pressure(&mut self) {
        let target = self.config.pressure_lines;
        while self.scrollback.len() > target {
            self.scrollback.pop_front();
        }
    }
}
```

### 29.2 Atlas 大小管理

```rust
impl GlyphAtlas {
    const MAX_SIZE: u32 = 4096; // 最大 4096x4096
    const INITIAL_SIZE: u32 = 2048;

    /// Atlas 满时的策略
    pub fn on_atlas_full(&mut self) {
        if self.size < Self::MAX_SIZE {
            // 扩展 Atlas
            self.resize(self.size * 2);
        } else {
            // 已达最大，LRU 淘汰最少使用的字形
            self.evict_lru(self.cache.len() / 4);
        }
    }
}
```

### 29.3 文件树缓存限制

```rust
impl FileTreePane {
    /// 最大展开深度（防止巨型 monorepo 内存爆炸）
    const MAX_DEPTH: usize = 12;
    /// 最大缓存节点数
    const MAX_NODES: usize = 50_000;

    /// 使用 ignore crate 跳过 .gitignore 中的文件
    fn should_skip(&self, path: &Path) -> bool {
        self.gitignore_matcher.matched(path, path.is_dir()).is_ignore()
    }
}
```

---

## 30. 架构决策记录 (ADR)

### ADR-001: 使用 wgpu 而非 glow (OpenGL)

**决策**: 使用 wgpu 作为 GPU 渲染后端。

**理由**:
- wgpu 抽象了 Vulkan/DX12/Metal/OpenGL，一套代码覆盖所有平台
- Windows 上首选 DX12 后端，避免 OpenGL 驱动碎片化问题
- 现代 API 设计，支持 compute shader（未来可用于文本 shaping 加速）
- Alacritty 和 Rio Terminal 已验证 wgpu 用于终端渲染的可行性

**代价**: 学习曲线较 glow 陡；shader 必须用 WGSL 编写。

### ADR-002: 自研 VT 解析器，不使用 vte crate

**决策**: 从零实现 VT 状态机，不依赖 Alacritty 的 `vte` crate。

**理由**:
- `vte` 是 Alacritty 特化的，与 Agent 通知检测（OSC 9/99/777）耦合不便
- 自研可在解析层直接嵌入通知/Agent 检测逻辑，无需二次遍历
- 完全控制边界情况处理和错误恢复策略
- 可以针对 AI Agent 常用的 OSC 序列做优先适配

**代价**: 初期工作量大；需要用 vttest 等工具充分验证兼容性。

### ADR-003: 使用 tree-sitter 进行语法高亮

**决策**: 代码预览面板使用 tree-sitter 而非正则表达式高亮。

**理由**:
- 语义准确（区分变量名和关键字，正则做不到）
- 支持增量解析（文件修改后只重解析变更部分）
- 可复用 tree 提供代码折叠、符号大纲
- 社区维护 200+ 语言语法

**代价**: 每个语言语法是 C 编译单元，增加构建时间和二进制体积。接受这一代价，功能完整性优先。

### ADR-004: 使用 git2 (libgit2) 而非 git 子进程

**决策**: 文件树和 Diff 面板通过 `git2` crate 读取 git 状态。

**理由**:
- 无进程启动开销（Windows 上 spawn 很慢）
- 可以缓存 git repo handle，避免重复打开
- 文件树和 Diff 面板可共享同一个 repo 实例
- 不依赖用户系统是否安装了 git

**代价**: libgit2 增加约 2MB 二进制体积；某些高级 git 功能（如 sparse checkout）支持不完整。

### ADR-005: 使用 russh 实现 SSH pane

**决策**: SSH 功能由 `russh` crate 在进程内实现，不调用系统 ssh。

**理由**:
- 可以精确控制端口转发（浏览器 pane 路由远程 localhost）
- 会话级持久化（可序列化连接参数用于恢复）
- 不依赖用户系统 ssh 配置正确性
- 密码/密钥认证 UI 可完全集成

**代价**: 不支持 ssh_config 中的所有指令（如 ProxyJump 链较复杂）；需要自行实现 known_hosts 验证。

### ADR-006: Windows 字体渲染策略

**决策**: 默认 FreeType，提供 DirectWrite 可选后端。

**理由**:
- FreeType 跨平台一致性好，开发/调试成本低
- 部分 Windows 用户偏好 ClearType 亚像素渲染（DirectWrite 提供）
- 通过配置切换，满足两类用户偏好

```toml
[font]
# "freetype" (默认, 跨平台一致) | "directwrite" (Windows 原生 ClearType)
backend = "freetype"
```

---

## 31. Windows 平台专项

### 31.1 ConPTY 已知问题与解法

| 问题 | 表现 | 解法 |
|------|------|------|
| Resize 数据丢失 | 调整窗口大小时输出丢失/乱码 | resize 前暂停读取，等待短暂静默后恢复 |
| UTF-8 编码页 | 默认非 UTF-8，中文乱码 | 创建进程前设置 `SetConsoleOutputCP(65001)` |
| Ctrl+C 语义 | GenerateConsoleCtrlEvent 行为不同于 SIGINT | 直接写入 ETX (0x03) 到 PTY input |
| VT 序列过滤 | ConPTY 消费部分 CSI 序列不传递 | 记录已知被吃掉的序列，绕过处理 |
| 进程树残留 | 关闭 ConPTY 后子进程可能不退出 | Job Object 包裹子进程树，统一终止 |
| 启动延迟 | ConPTY + shell 启动约 200-500ms | 预热池（提前创建备用 ConPTY） |

### 31.2 DPI 与 Manifest

```xml
<!-- app.manifest (嵌入可执行文件) -->
<application xmlns="urn:schemas-microsoft-com:asm.v3">
  <windowsSettings>
    <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">
      PerMonitorV2
    </dpiAwareness>
  </windowsSettings>
</application>
```

winit 会自动处理 `WM_DPICHANGED` 消息，但需确保：
- Font atlas 在跨显示器拖拽时重建
- UI 元素使用逻辑像素而非物理像素定义尺寸

### 31.3 Toast 通知 AUMID

```rust
#[cfg(target_os = "windows")]
pub fn register_aumid() {
    // 通过 shortcut 或注册表设置 AppUserModelID
    // 否则 Toast 通知无法正确显示/持久化到 Action Center
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
    unsafe {
        SetCurrentProcessExplicitAppUserModelID(w!("com.ttmux.terminal")).ok();
    }
}
```

---

## 32. 开发者指南

### 32.1 如何新增终端转义序列

1. 在 `ttmux-terminal/src/parser.rs` 的状态机中添加序列识别
2. 在 `ttmux-terminal/src/handler.rs` 添加处理逻辑
3. 编写单元测试（输入字节 → 验证 Grid 状态）
4. 用 vttest 或实际程序（vim/htop）验证

### 32.2 如何新增 Pane 类型

1. 在对应 crate 中实现 `Pane` trait:
```rust
pub trait Pane: Send {
    fn id(&self) -> PaneId;
    fn render(&self, renderer: &mut Renderer, area: Rect);
    fn handle_input(&mut self, event: InputEvent) -> Option<Box<dyn DomainEvent>>;
    fn handle_resize(&mut self, cols: u16, rows: u16);
    fn title(&self) -> &str;
}
```
2. 在 `src/main.rs` 注册到 PaneManager
3. 添加对应的 Action 变体用于创建
4. 在布局系统中测试分屏兼容性

### 32.3 如何调试渲染问题

- 启用 `WGPU_TRACE=./trace` 环境变量，用 wgpu player 回放 GPU 命令
- 使用 RenderDoc / PIX (Windows) 捕获帧
- 开启 debug overlay: `--debug-overlay` flag 显示脏区域、Atlas 利用率、帧时间

### 32.4 如何添加平台实现

在 `ttmux-core` 中定义 trait → 在各 crate 中 `#[cfg(target_os)]` 分支实现 → 通过工厂函数统一创建。

---

| 项目 | 参考价值 |
|------|---------|
| [Alacritty](https://github.com/alacritty/alacritty) | VT 解析器、Grid 数据结构、GPU 渲染 |
| [WezTerm](https://github.com/wez/wezterm) | 终端协议完整性、字体 fallback、连字 |
| [Rio Terminal](https://github.com/raphamorim/rio) | wgpu 渲染管线、现代 Rust 架构 |
| [Zed Editor](https://github.com/zed-industries/zed) | GPU 文本渲染、高性能 UI |
| [cosmic-text](https://github.com/pop-os/cosmic-text) | 跨平台文本 shaping + 渲染 |
| [Ghostty](https://github.com/ghostty-org/ghostty) | 原版 cmux 依赖的终端引擎设计（参考） |

## 附录 B: 术语表

| 术语 | 解释 |
|------|------|
| PTY | Pseudo Terminal，伪终端设备 |
| ConPTY | Windows 的伪控制台 API (Windows 10 1809+) |
| VT100 | DEC 视频终端标准，现代终端仿真的基础 |
| CSI | Control Sequence Introducer (ESC [)，控制序列引导符 |
| OSC | Operating System Command (ESC ])，操作系统命令 |
| SGR | Select Graphic Rendition，图形属性选择 |
| Atlas | GPU 纹理图集，存放预光栅化的字形位图 |
| Shaping | 文本整形，将字符序列映射为字形序列（处理连字等） |
| DPI Scaling | 高分屏缩放，Windows = 125%/150%, macOS = @2x |
| Scrollback | 终端滚动历史缓冲区 |
| IME | Input Method Editor，输入法编辑器 |

---

## 附录 C: 开发环境搭建

### Windows

```powershell
# 1. 安装 Rust
winget install Rustlang.Rustup

# 2. 安装 Visual Studio Build Tools (C++ workload)
winget install Microsoft.VisualStudio.2022.BuildTools

# 3. 安装系统依赖
# wgpu 需要 Vulkan SDK (可选，DX12 默认可用)
winget install LunarG.VulkanSDK

# 4. Clone 并构建
git clone https://github.com/user/ttmux.git
cd ttmux
cargo build
```

### Linux (Ubuntu/Debian)

```bash
# 1. 安装 Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# 2. 安装系统依赖
sudo apt install -y \
    build-essential \
    cmake \
    pkg-config \
    libfreetype6-dev \
    libfontconfig1-dev \
    libxcb-render0-dev \
    libxcb-shape0-dev \
    libxcb-xfixes0-dev \
    libxkbcommon-dev \
    libwayland-dev \
    libgtk-3-dev \      # 用于 wry (WebView)
    libwebkit2gtk-4.1-dev  # WebKitGTK

# 3. Clone 并构建
git clone https://github.com/user/ttmux.git
cd ttmux
cargo build
```

### macOS

```bash
# 1. 安装 Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# 2. 安装 Xcode Command Line Tools
xcode-select --install

# 3. Clone 并构建
git clone https://github.com/user/ttmux.git
cd ttmux
cargo build
```

---

*文档版本: 1.0.0*
*最后更新: 2026-05-19*
*作者: ttmux 开发团队*
