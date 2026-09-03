# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Coding Guidelines

These four rules reduce common AI coding mistakes. Follow them on every task.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

### 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them — don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it — don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: every changed line should trace directly to the user's request.

### 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] -> verify: [check]
2. [Step] -> verify: [check]
3. [Step] -> verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

## Project Overview

**ttmux** is an AI-native terminal multiplexer for Windows built with Electron + React. Its primary differentiator is deep integration with AI coding agents (Claude Code, Codex, Gemini, etc.) — session history browsing, live context monitoring, and automatic session resume.

## Commands

```bash
# Development (hot-reload via electron-vite)
npm run dev

# Production build (outputs to dist/)
npm run build

# Package to installer/portable EXE (outputs to release/)
npm run package
npm run package:portable
npm run package:installer

# Alternative: package using electron-packager (outputs to D:\ttmux-build)
build_exe.bat
```

Unit tests: `npm test` (vitest, `tests/*.test.ts`) and `npm run test:relay` (Python unittest for the remote relay script).

## Architecture

This is a standard 3-process Electron app. All renderer↔main communication goes through a single contextBridge namespace exposed as `window.ttmux`.

### Process Boundaries

```
src/main/        → Node.js / Electron main process
src/preload/     → contextBridge glue (exposes window.ttmux.*)
src/renderer/    → React 18 UI (no Node.js access)
```

**The full `window.ttmux` API surface is defined in `src/preload/index.ts`** — this is the single source of truth for what the renderer can call.

### Main Process Modules (`src/main/`)

Each feature module exports a `setup*IPC()` function that registers `ipcMain.handle` listeners. All are called from `src/main/index.ts` during startup:

| Module | Responsibility |
|--------|---------------|
| `index.ts` | PTY process pool (`Map<id, IPty>`), window lifecycle, app menu wiring |
| `claudeMonitor.ts` | Polls `~/.claude[-internal]/projects/<encoded-cwd>/*.jsonl` every 1s; pushes `ClaudeState` to renderer via `claude:update` broadcast |
| `vault.ts` | Scans AI agent session dirs (Claude, Codex, OpenCode, Gemini) and returns `VaultSession[]` |
| `socket.ts` | Named pipe server at `\\.\pipe\ttmux` — bridges external CLI tool to renderer actions |
| `config.ts` | Reads/writes `~/.ttmux/config.json` (font, shell, theme, custom commands) |
| `session.ts` | Saves/loads workspace layout to Electron's userData path (`sessions/session.json`) |
| `filesystem.ts` | File tree, git diff/status/branch, directory picker |
| `appMenu.ts` | Native app menu (File/Edit/View/Window/Help) + recent folders list |
| `agentProcess.ts` | Pure helpers deciding whether a process record / pgrep line is a local Claude/Codex agent (remote launchers such as ssh excluded) |

### Renderer Architecture (`src/renderer/`)

**`App.tsx`** is the top-level component. It owns:
- `ThemeContext` (light/dark, applies CSS variables to `document.documentElement`)
- `workspaces: Workspace[]` — each workspace has a `splits: SplitNode` tree and `activePaneId`
- `panes: PaneInfo[]` — flat map of all open terminal/browser panes

**Split layout** is a recursive binary tree:
```ts
type SplitNode =
  | { type: 'leaf'; paneId: number }
  | { type: 'split'; direction: 'horizontal' | 'vertical'; ratio: number; first: SplitNode; second: SplitNode }
```
`SplitContainer.tsx` renders this tree recursively.

**Key renderer components:**
- `TerminalPane.tsx` — xterm.js instance with WebGL renderer, FitAddon, Tab completion, `BlockParser` for prompt detection, and Claude monitor binding
- `VaultPane.tsx` — displays `VaultSession[]` grouped by agent; double-click restores session
- `BrowserPane.tsx` — embedded `<webview>` with multi-tab support
- `ClaudeUsageBar.tsx` — bottom status bar showing context %, tokens, current tool, Todo progress
- `RightPanel.tsx` — switchable right panel (FileTree / GitDiff / Vault / SmartPreview)

### Claude Monitor Data Flow

1. `TerminalPane` calls `window.ttmux.claude.bind(paneId, cwd)` when a terminal gains focus or changes directory
2. Main process `claudeMonitor.ts` finds the newest `.jsonl` file in `~/.claude[-internal]/projects/<encoded-cwd>/` created after bind time
3. It incrementally reads new lines (byte-offset tracking), parsing token usage and tool calls from JSONL
4. Every 1 second, it broadcasts all monitor states via `claude:update` IPC event
5. `ClaudeUsageBar` subscribes and renders the latest state
6. Hook data from `%TEMP%/ccmux_hud.json` is merged in for more accurate context window percentages
7. Remote (SSH) sessions: on the server, `resources/remote/ttmux-relay.py` runs as Claude Code's statusline (caches usage to `~/.ttmux/usage/<session_id>.json`) and as four hooks that emit an OSC 777 frame via the hook output field `terminalSequence` (hooks/statusline run detached, so `/dev/tty` is unavailable); `TerminalPane` routes OSC 777 bodies starting with `ttmux;usage;` to `claude:ingest` (`utils/ttmuxOsc.ts`), which creates a `source: 'remote'` monitor in `claudeMonitor.ts` (parsing/mapping in `usageRelay.ts`, no local file access, 30-minute staleness, 60-second bind grace); the status bar unbinds a remote monitor as soon as no remote launcher process (ssh/wsl/plink/mosh/et) remains in the pane's process tree (`pty:isRemoteLaunched`)

### Theming

Themes are defined in `src/renderer/utils/themeConfig.ts` as named objects with `ui` (CSS var values) and `xterm` (xterm.js color palette) sub-objects. `App.tsx` applies `ui` colors as CSS custom properties on `document.documentElement`. Tailwind classes like `bg-term-bg` and `text-primary` map to these CSS variables via `tailwind.config.js`.

### IPC Pattern

When adding a new main-process feature:
1. Create `src/main/myFeature.ts` with `export function setupMyFeatureIPC() { ipcMain.handle(...) }`
2. Call `setupMyFeatureIPC()` in `src/main/index.ts`
3. Expose the renderer-facing API in `src/preload/index.ts` under `contextBridge.exposeInMainWorld('ttmux', { ... })`
4. Add the TypeScript type to `src/renderer/global.d.ts`

### Build System

- **electron-vite** builds all 3 processes: main → `dist/main/`, preload → `dist/preload/`, renderer → `dist/renderer/`
- Tailwind CSS is processed via PostCSS during the renderer build
- Native modules (`node-pty`, `ssh2`) are listed as `external` in the vite main config and must be pre-built for the target Electron version
- `electron-builder` produces NSIS installer and portable EXE from `release/` using the `build` section in `package.json`
- `build_exe.bat` uses `electron-packager` instead (outputs to `D:\ttmux-build`) — a separate lighter packaging path

### Path Alias

In renderer TypeScript/TSX, `@/` maps to `src/renderer/` (configured in both `tsconfig.json` and `electron.vite.config.ts`).
