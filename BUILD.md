# ttmux 打包指南

## 快速打包（测试版）

一键打包到 `D:\ttmux-test\ttmux-win32-x64\ttmux.exe`：

```batch
build_exe.bat
```

或手动执行：

```powershell
cd "."
npx electron-packager . ttmux --platform=win32 --arch=x64 --out=D:\ttmux-test --overwrite --asar --ignore="^/(src|target|release|\.git|\.codebuddy|\.vscode|dev_log|pkg_log|package_log|\$null|_check_sizes|DEVELOPMENT|tailwind\.config|postcss\.config|tsconfig|electron\.vite\.config|update-server)"
```

## 流程说明

### 1. 构建（编译 TS/TSX → JS）

```powershell
npm run build
```

输出到 `dist/` 目录：
- `dist/main/index.js` — 主进程
- `dist/preload/index.mjs` — 预加载脚本
- `dist/renderer/` — 渲染进程（HTML/CSS/JS）

### 2. 打包（生成可执行文件）

使用 `electron-packager`：

```powershell
npx electron-packager . ttmux --platform=win32 --arch=x64 --out=D:\ttmux-test --overwrite --asar --ignore="^/(src|target|release|\.git|\.codebuddy|\.vscode|dev_log|pkg_log|package_log|\$null|_check_sizes|DEVELOPMENT|tailwind\.config|postcss\.config|tsconfig|electron\.vite\.config|update-server)"
```

参数说明：
| 参数 | 作用 |
|------|------|
| `--platform=win32` | 目标平台 Windows |
| `--arch=x64` | 64 位架构 |
| `--out=D:\ttmux-test` | 输出目录 |
| `--overwrite` | 覆盖已有打包结果 |
| `--asar` | 将 app 文件打包为 asar 归档 |
| `--ignore=...` | 排除源码/配置等非运行时文件 |

### 3. 产物

```
D:\ttmux-test\ttmux-win32-x64\
├── ttmux.exe          # 主程序（~180 MB）
├── resources/
│   └── app.asar       # 应用代码归档
├── *.dll              # Electron 运行时依赖
└── ...
```

## 开发模式（热更新）

```powershell
npm run dev
```

无需打包，直接启动 Electron + Vite 热更新。

## 发布版打包（安装程序）

如需生成 NSIS 安装程序或 portable exe（使用 electron-builder）：

```powershell
npm run package:installer   # NSIS 安装程序 → release/
npm run package:portable    # Portable exe → release/
```

> 注意：发布版打包耗时较长（2-5 分钟），测试阶段建议用 `build_exe.bat`。
