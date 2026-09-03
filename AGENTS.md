# AGENTS.md

给 Codex 等 agent 的入口说明。

1. 先读 `CLAUDE.md`：项目架构、三进程边界、IPC 约定、编码纪律（Think before coding / Simplicity first / Surgical changes / Goal-driven）。这些规则同样适用于你。
2. Run offline validation before publishing.
3. 验证命令：`npx tsc --noEmit -p tsconfig.json`、`npm test`、`py -3 -m unittest -v tests/relay_test.py`（Windows）或 `npm run test:relay`（Linux/WSL）、`npm run build`。改动后至少跑前两条。
4. 不要改回去的约束：Claude Code 的 hook/statusline 子进程没有控制终端，远端用量只能经 hook 的 `terminalSequence`（OSC 777，≤ 4096 字节）回传；hook 事件下 stdout 只允许一行只含 `terminalSequence` 的 JSON。
5. 提交信息沿用仓库风格（`feat:` / `fix:` / `test:` / `docs:` 前缀，中文摘要）。
