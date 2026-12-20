#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( EUID == 0 )); then
  echo 'Run as your normal SSH user. Only provisioning uses sudo.' >&2
  exit 1
fi
for tool in /usr/bin/node npm tar /usr/bin/python3 openssl /usr/bin/mpv ffmpeg ffprobe systemctl sudo; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
for runtime in node /usr/bin/node; do
  "$runtime" -e 'const [major,minor]=process.versions.node.split(".").map(Number)
    if (major < 22 || (major === 22 && minor < 13)) throw Error("Install system Node.js 22.13 or newer")'
done
echo 'Installing build dependencies...'
# esbuild and resvg ship platform binaries in their optional packages.
npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
NODE_OPTIONS=--max-old-space-size=384 npm run build
node scripts/render-progress.mjs
echo 'Installing production dependencies...'
npm ci --omit=dev --include=optional --ignore-scripts --no-audit --no-fund
echo 'Setting up the system services with sudo...'
sudo bash scripts/provision.sh "${1:-install}"
