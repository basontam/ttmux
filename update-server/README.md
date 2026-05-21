# ttmux 自动更新服务

内网部署的轻量更新服务，为 ttmux 客户端提供版本检测和安装包下载。

## 架构

```
客户端 (ttmux.exe)                    内网服务器 (Nginx)
─────────────────                    ─────────────────────
启动 + 每4小时 →  GET /ttmux/latest.json  →  返回版本信息
                 比较版本号
                 有新版本 → 显示通知条
                 用户点击"立即更新"
                 → GET /ttmux/releases/ttmux-setup-x.x.x.exe
                 → 下载到临时目录
                 → SHA256 校验
                 → NSIS /S 静默安装
                 → 退出 → 新版本启动
```

## 服务器要求

- Nginx (或任何 HTTP 静态文件服务)
- 可被客户端网络访问的内网 IP

## 首次部署

```bash
# 1. 修改 nginx.conf 中的 server_name 为你的服务器 IP/域名
# 2. 执行部署
TTMUX_DEPLOY_HOST=updates.example.invalid TTMUX_DEPLOY_USER=deploy ./deploy.sh
```

## 发布新版本

```bash
# 1. 在 ttmux 项目中打包 exe（npm run package:installer）
# 2. 发布到服务器
TTMUX_DEPLOY_HOST=updates.example.invalid TTMUX_DEPLOY_USER=deploy TTMUX_UPDATE_BASE_URL=https://updates.example.invalid/ttmux ./publish.sh 1.2.0 ../release/ttmux-setup-1.2.0.exe
```

## 客户端配置

在 ttmux 设置面板中配置更新服务器地址：

```
https://updates.example.invalid/ttmux
```

或手动编辑 `~/.ttmux/config.json`：

```json
{
  "updateServerUrl": "https://updates.example.invalid/ttmux"
}
```

## latest.json 格式

```json
{
  "version": "1.2.0",
  "url": "https://updates.example.invalid/ttmux/releases/ttmux-setup-1.2.0.exe",
  "sha256": "a1b2c3d4...",
  "releaseNotes": "新增 workspace 管理、快捷切换面板",
  "releaseDate": "2026-05-21"
}
```

| 字段 | 必须 | 说明 |
|------|------|------|
| version | ✓ | 语义化版本号 |
| url | ✓ | 安装包下载地址 |
| sha256 | 可选 | 安装包 SHA256 哈希（用于完整性校验） |
| releaseNotes | 可选 | 更新日志摘要 |
| releaseDate | 可选 | 发布日期 |

## 目录结构

服务器上的文件布局：

```
/var/www/ttmux-releases/
├── latest.json
├── ttmux-setup-1.0.0.exe
├── ttmux-setup-1.1.0.exe
└── ttmux-setup-1.2.0.exe
```
