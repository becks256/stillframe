#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -L /opt/stillframe/current ]] || { echo 'Use scripts/install.sh first.' >&2; exit 1; }
exec bash scripts/install.sh --update
