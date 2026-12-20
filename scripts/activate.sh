#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
(( EUID == 0 )) || { echo 'Use sudo bash scripts/activate.sh.' >&2; exit 1; }
old=picture-frame.service
player=stillframe-mpv.service
app=stillframe.service
systemctl is-active --quiet "$app" || { echo 'Install and start Stillframe first.' >&2; exit 1; }
if systemctl is-enabled --quiet "$player" 2>/dev/null; then
  echo 'Stillframe playback is already enabled.' >&2
  exit 1
fi
# Run the probe as the API account to verify actual socket access. Use a public working directory.
probe=$(realpath scripts/verify-player.mjs)
verify_player() {
  runuser -u stillframe -- /usr/bin/node --input-type=module - "$@" < "$probe"
}
cd /opt/stillframe/current
verify_player --selection
was_running=false
was_enabled=false
if systemctl is-active --quiet "$old"; then was_running=true; fi
if systemctl is-enabled --quiet "$old" 2>/dev/null; then was_enabled=true; fi
rollback() {
  echo 'Restoring the previous display service.'
  systemctl stop "$player" || true
  systemctl disable "$player" "$app" || true
  if $was_enabled; then systemctl enable "$old" || true; fi
  if $was_running; then systemctl start "$old" || true; fi
}
trap rollback EXIT
trap 'exit 1' INT TERM HUP
if $was_running; then systemctl stop "$old"; fi
systemctl start "$player"
verify_player
read -r -t 180 -p 'Is the chosen media visible and correct on HDMI? Type YES to switch at boot: ' answer
[[ $answer == YES ]] || exit 1
systemctl is-active --quiet "$app"
systemctl is-active --quiet "$player"
verify_player
systemctl enable "$player" "$app"
if $was_enabled; then systemctl disable "$old"; fi
trap - EXIT INT TERM HUP
echo 'Stillframe is enabled for startup.'
