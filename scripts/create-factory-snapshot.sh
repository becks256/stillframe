#!/usr/bin/env bash
set -euo pipefail
[[ $EUID == 0 ]] || { echo 'Run with sudo bash scripts/create-factory-snapshot.sh.' >&2; exit 1; }
[[ ! -e /opt/picture-frame/factory && ! -L /opt/picture-frame/factory ]] ||
  { echo 'The protected factory snapshot already exists.' >&2; exit 1; }
[[ ! -e /var/lib/stillframe-reset/in-progress && ! -e /run/stillframe-request/restore ]] || exit 1
restart=()
for unit in stillframe-mpv.service stillframe.service; do
  if systemctl is-active --quiet "$unit"; then restart+=("$unit"); fi
done
resume_staging() {
  if (( ${#restart[@]} )); then systemctl start "${restart[@]}"; fi
}
trap resume_staging EXIT
systemctl stop stillframe.service stillframe-mpv.service
/usr/bin/python3 -EsB /usr/local/lib/stillframe/factory.py snapshot
echo 'Verified and sealed /opt/picture-frame/factory.'
