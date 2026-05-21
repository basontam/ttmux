#!/bin/bash
# ttmux 更新服务部署脚本（服务器已部署完成，此脚本仅供参考/重建时使用）
# 服务器: updates.example.invalid (updates.example.invalid)
# 用户: basontam

set -e

SSH_HOST="${TTMUX_DEPLOY_HOST:?Set TTMUX_DEPLOY_HOST}"
SSH_USER="${TTMUX_DEPLOY_USER:?Set TTMUX_DEPLOY_USER}"
REMOTE_DIR="/var/www/ttmux"

echo "=== ttmux 更新服务部署 ==="
echo "目标: ${SSH_USER}@${SSH_HOST}:${REMOTE_DIR}"
echo ""

# 1. 创建远程目录
echo "[1/3] 创建远程目录..."
ssh "${SSH_USER}@${SSH_HOST}" "sudo mkdir -p ${REMOTE_DIR}/releases"

# 2. 上传 latest.json
echo "[2/3] 上传 latest.json..."
scp releases/latest.json "${SSH_USER}@${SSH_HOST}:/tmp/latest.json"
ssh "${SSH_USER}@${SSH_HOST}" "sudo cp /tmp/latest.json ${REMOTE_DIR}/latest.json && rm /tmp/latest.json"

# 3. Nginx 配置（已通过 /etc/nginx/default.d/ttmux.conf 部署）
echo "[3/3] Nginx 已预配置，跳过..."

echo ""
echo "✓ 部署完成！"
echo "  更新检测地址: https://updates.example.invalid/ttmux/latest.json"
echo ""
echo "发布新版本请使用: ./publish.sh <version> [exe_path]"
