# ttmux 构建指南

在 Windows x64 的仓库根目录运行以下命令。

## 开发与测试

```powershell
npm ci
npm run dev
```

运行类型检查和单元测试：

```powershell
npx tsc --noEmit
npm test
py -3 -m unittest -v tests/relay_test.py
```

## 生成解压版

```powershell
npm run build
node pack-v05.cjs
```

程序位于输出目录中的 `ttmux-win32-x64\ttmux.exe`；分发时保留整个 `ttmux-win32-x64` 文件夹。
默认输出目录在 D 盘。要换盘或保留不同构建，可在打包前将 `$env:TTMUX_OUT_DIR` 设为仓库以外的新目录。

## 生成安装包

用 `npm run package:installer` 生成 NSIS 安装程序，或用 `npm run package:portable` 生成单文件便携版。两者输出到 `release/`。
使用 Inno Setup 的发布流程见 [RELEASE.md](RELEASE.md)。
