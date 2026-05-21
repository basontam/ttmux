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

### 3. 打包裸 exe（Inno Setup 源）

```powershell
npx electron-packager . ttmux --platform=win32 --arch=x64 --out="D:\ttmux-test" --overwrite --asar --ignore="^/(src|target|release|\.git|\.codebuddy|\.vscode|dev_log|pkg_log|package_log|\$null|_check_sizes|DEVELOPMENT|tailwind\.config|postcss\.config|tsconfig|electron\.vite\.config|update-server)"
```

### 4. 打包 Setup EXE（Inno Setup）

```powershell
python -c "import subprocess; subprocess.run([r'C:\Users\example-user\AppData\Local\Programs\Inno Setup 6\ISCC.exe', r'.\installer.iss'])"
```

输出：`.\release\ttmux-X.Y.Z-x64-setup.exe`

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

- `--ignore` 参数**必须加**，否则 asar 会打入源码导致 setup exe 膨胀到 300MB+（正常约 100MB）
- exe 文件名必须与 `latest.json` 中的 `url` 字段一致
- 步骤 3 必须通过 PowerShell 执行（bash 下 `D:\ttmux-test` 路径会被错误解析）
- 上传 `release\ttmux-X.Y.Z-x64-setup.exe` 和 `update-server\releases\latest.json` 到服务器由运维在服务器端完成
