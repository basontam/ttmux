#!/bin/bash
# ttmux 新版本发布脚本
# 用法: ./publish.sh <version> [exe_path]
# 示例: ./publish.sh 1.2.0 ../release/ttmux-setup-1.2.0.exe

set -e

VERSION="${1:?请提供版本号，如 1.2.0}"
EXE_PATH="${2:-../release/ttmux-setup-${VERSION}.exe}"
SSH_HOST="${TTMUX_DEPLOY_HOST:?Set TTMUX_DEPLOY_HOST}"
SSH_USER="${TTMUX_DEPLOY_USER:?Set TTMUX_DEPLOY_USER}"
REMOTE_DIR="/var/www/ttmux"
UPDATE_BASE_URL="${TTMUX_UPDATE_BASE_URL:?Set TTMUX_UPDATE_BASE_URL}"

echo "=== ttmux v${VERSION} 发布 ==="
echo ""

# 1. 检查 exe 文件存在
if [ ! -f "${EXE_PATH}" ]; then
    echo "错误: 找不到安装包 ${EXE_PATH}"
    echo "请先打包生成 exe 文件"
    exit 1
fi

# 2. 计算 SHA256
echo "[1/4] 计算 SHA256..."
SHA256=$(sha256sum "${EXE_PATH}" | awk '{print $1}')
echo "  SHA256: ${SHA256}"

# 3. 更新 latest.json
echo "[2/4] 更新 latest.json..."
EXE_FILENAME="ttmux-setup-${VERSION}.exe"
REMOTE_URL="${UPDATE_BASE_URL}/releases/${EXE_FILENAME}"
RELEASE_DATE=$(date +%Y-%m-%d)

cat > releases/latest.json << EOF
{
  "version": "${VERSION}",
  "url": "${REMOTE_URL}",
  "sha256": "${SHA256}",
  "releaseNotes": "ttmux v${VERSION}",
  "releaseDate": "${RELEASE_DATE}"
}
EOF

echo "  latest.json 已更新"

# 4. 上传到服务器（先 scp 到 /tmp，再 sudo cp 到目标路径）
echo "[3/4] 上传安装包到服务器..."
scp "${EXE_PATH}" "${SSH_USER}@${SSH_HOST}:/tmp/${EXE_FILENAME}"
ssh "${SSH_USER}@${SSH_HOST}" "sudo cp /tmp/${EXE_FILENAME} ${REMOTE_DIR}/releases/${EXE_FILENAME} && rm /tmp/${EXE_FILENAME}"

echo "[4/4] 上传 latest.json..."
scp releases/latest.json "${SSH_USER}@${SSH_HOST}:/tmp/latest.json"
ssh "${SSH_USER}@${SSH_HOST}" "sudo cp /tmp/latest.json ${REMOTE_DIR}/latest.json && rm /tmp/latest.json"

echo ""
echo "✓ v${VERSION} 发布完成！"
echo "  下载地址: ${REMOTE_URL}"
echo "  检测地址: ${UPDATE_BASE_URL}/latest.json"
