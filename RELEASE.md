# ttmux 发版流程

## 前置条件

- Node.js 已安装
- Inno Setup 6 已安装（路径：`C:\Users\example-user\AppData\Local\Programs\Inno Setup 6\ISCC.exe`）
- 项目目录：`.`

## 发版步骤

### 1. 更新版本号

修改两个文件中的版本号（假设新版本为 `X.Y.Z`）：

- `package.json` → `"version": "X.Y.Z"`
- `installer.iss` → `AppVersion=X.Y.Z` 和 `OutputBaseFilename=ttmux-X.Y.Z-x64-setup`

### 2. 构建

```powershell
cd "."
npx electron-vite build
```

### 3. 打包裸 exe（electron-packager）

**必须使用 `pack.cjs` 脚本**，不要直接在命令行写 `--ignore` 正则（bash/PowerShell 会破坏正则中的 `$`、`\` 等字符，导致排除规则静默失效）。

```powershell
cd "."
node pack.cjs
```

输出：`D:\ttmux-test\ttmux-win32-x64\`

#### 排除规则说明

`pack.cjs` 中的 `ignore` 数组控制哪些文件**不打入** app.asar。必须排除的内容：

| 排除项 | 原因 |
|--------|------|
| `/src` | TypeScript 源码，已编译到 dist/ |
| `/target` | Rust CLI 编译产物（与 Electron 无关） |
| `/release` | 旧的 setup exe 和打包产物（嵌套会导致 asar 膨胀到 GB 级） |
| `/ttmux-test*` | 历史打包输出目录（同上） |
| `/update-server` | 更新服务器配置，不属于客户端 |
| `/.git` | 版本控制历史 |
| `/.codebuddy` | AI 辅助工具缓存 |
| `/.vscode` | 编辑器配置 |
| `/$null` | Windows 空文件残留 |
| 各种 `*.md`、`*.bat`、`*.iss` | 文档和构建脚本，运行时不需要 |
| `tailwind.config`、`postcss.config`、`tsconfig`、`electron.vite.config` | 构建配置，运行时不需要 |
| `/dev_log*`、`/pkg_log*`、`/package_log*` | 日志文件 |

#### 不能排除的内容

| 保留项 | 原因 |
|--------|------|
| `/node_modules` | 生产依赖（node-pty、ssh2、xlsx 等）运行时必需。由 `prune: true` 自动移除 devDependencies |
| `/dist` | electron-vite 编译产物，是实际运行的代码 |
| `/README.md` | 应用帮助菜单打开的本地使用说明 |
| `/resources` | 应用图标（icon.ico、tray png） |
| `/package.json` | Electron 入口点声明和依赖清单 |

#### 原生模块处理

`node-pty` 和 `ssh2` 包含 `.node` 原生二进制文件，不能打入 asar 压缩包。通过 `asar.unpackDir` 配置将它们解压到 `app.asar.unpacked/` 目录：

```js
asar: { unpackDir: '**/node_modules/{node-pty,ssh2}/**' }
```

#### 预期大小

- `app.asar`：~120MB（production node_modules + dist）
- `app.asar.unpacked`：~60MB（node-pty、ssh2 原生文件）
- 整个 `ttmux-win32-x64/` 目录：~450MB（含 Electron binary ~250MB）
- 最终 setup exe：**~100MB**（经 lzma2/ultra64 压缩）

### 4. 打包 Setup EXE（Inno Setup）

```powershell
& "C:\Users\example-user\AppData\Local\Programs\Inno Setup 6\ISCC.exe" ".\installer.iss"
```

输出：`.\release\ttmux-X.Y.Z-x64-setup.exe`

> 耗时约 2 分钟（lzma2/ultra64 压缩 450MB 数据）。

### 5. 计算 SHA256

```powershell
certutil -hashfile ".\release\ttmux-X.Y.Z-x64-setup.exe" SHA256
```

### 6. 更新 latest.json

编辑 `.\update-server\releases\latest.json`：

```json
{
  "version": "X.Y.Z",
  "url": "https://updates.example.invalid/ttmux/releases/ttmux-X.Y.Z-x64-setup.exe",
  "sha256": "<步骤5得到的哈希>",
  "releaseNotes": "<本次更新说明>",
  "releaseDate": "YYYY-MM-DD"
}
```

## 注意事项

### 关键：必须用 pack.cjs 脚本打包

直接在命令行写 `--ignore` 正则**不可靠**：
- Git Bash 会展开 `$`（如 `$null` 变成空字符串）
- Bash 的 extglob 会干扰正则中的 `\`
- PowerShell 对引号和反斜杠有自己的转义规则
- 即使正则看起来正确，electron-packager 在 Windows 下路径匹配可能不一致

`pack.cjs` 通过 Node.js API 直接传 RegExp 对象，**零 shell 转义问题**。

### installer.iss 的 Source 路径

`installer.iss` 第 18 行的 `Source:` 必须指向 `pack.cjs` 中 `out` 配置的输出路径。当前为：

```
Source: "D:\ttmux-test\ttmux-win32-x64\*"
```

如果修改了 `pack.cjs` 的 `out` 字段，必须同步修改 `installer.iss`。

### 如果 setup exe 超过 150MB

说明 asar 打入了不该有的内容。排查方法：

```powershell
node -e "const a=require('@electron/asar');const l=a.listPackage('D:\\ttmux-test\\ttmux-win32-x64\\resources\\app.asar');console.log(l.filter(f=>!f.includes('node_modules')).join('\n'))"
```

检查 `dist/`、`resources/`、`package.json` 和帮助菜单所需的 `README.md` 是否都在其中。

如果看到 `src/`、`target/`、`release/`、`.git/` 等，说明 `pack.cjs` 的 ignore 规则需要补充。

### 上传

上传 `release\ttmux-X.Y.Z-x64-setup.exe` 和 `update-server\releases\latest.json` 到服务器由运维在服务器端完成。
