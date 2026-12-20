#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $EUID == 0 ]] || exit 1
[[ ! -e /var/lib/stillframe-reset/in-progress && ! -e /run/stillframe-request/restore ]] ||
  { echo 'A factory restore is in progress.' >&2; exit 1; }
base=/opt/stillframe
data=/var/lib/stillframe
action=installation
if [[ -L $base/current || ${1:-} == --update ]]; then action=update; fi
echo "Starting Stillframe $action..."
for group in stillframe stillframe-media stillframe-ipc video render; do
  getent group "$group" >/dev/null || groupadd --system "$group"
done
id stillframe >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent \
  --gid stillframe --shell /usr/sbin/nologin stillframe
id stillframe-mpv >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent \
  --gid stillframe-ipc --shell /usr/sbin/nologin stillframe-mpv
usermod -aG stillframe-ipc,stillframe-media stillframe
install -d -o stillframe -g stillframe-media -m 2710 "$data"
install -d -o stillframe -g stillframe-media -m 2750 "$data/media"
install -d -o stillframe -g stillframe -m 0700 "$data/previews"
if [[ ! -e /etc/stillframe.env ]]; then
  password=$(openssl rand -hex 16)
  ( umask 077
    cat > /etc/stillframe.env <<CONFIG
FRAME_PASSWORD=$password
NETWORK=off
HOST=0.0.0.0
PORT=8080
PLAYER=mpv
DATA_DIR=/var/lib/stillframe
MPV_SOCKET=/run/stillframe-mpv/player.sock
MAX_UPLOAD_MB=1024
MAX_FILES=20
SECURE_COOKIE=false
CONFIG
  )
  echo "Initial frame password (save privately): $password"
fi
echo 'Copying the application and runtime dependencies...'
install -d -m 0755 "$base/releases"
release=$(mktemp -d "$base/releases/build-XXXXXXXX")
install -d "$release/dist"
cp -R --no-preserve=ownership dist/server dist/shared dist/web "$release/dist/"
cp -R --no-preserve=ownership package.json node_modules "$release/"
chmod -R u=rwX,go=rX "$release"
install -d -m 0755 /usr/local/lib/stillframe /opt/picture-frame
install -m 0644 scripts/appliance/*.py dist/progress/*.png /usr/local/lib/stillframe/
install -m 0644 deploy/stillframe-tmpfiles.conf /etc/tmpfiles.d/stillframe.conf
systemd-tmpfiles --create /etc/tmpfiles.d/stillframe.conf
install -m 0644 deploy/*.service deploy/*.socket deploy/*.path /etc/systemd/system/
install -m 0644 deploy/stillframe-portal.nft /etc/
if [[ -e /etc/stillframe-device ]]; then
  install -m 0644 deploy/stillframe.avahi /etc/avahi/services/stillframe.service
  install -m 0644 deploy/stillframe.dnsmasq /etc/NetworkManager/dnsmasq-shared.d/stillframe.conf
fi
systemctl daemon-reload
if [[ -L $base/current ]]; then
  ln -sfn "$(readlink "$base/current")" "$base/previous"
fi
ln -s "$release" "$release.link"
mv -Tf "$release.link" "$base/current"
if [[ $action == update ]] && systemctl is-active --quiet stillframe-mpv.service; then
  systemctl restart stillframe-mpv.service
fi
if [[ -e /etc/stillframe-device ]]; then
  systemctl restart stillframe-portal.service
  systemctl start stillframe-network.socket
  systemctl enable --now stillframe-restore.path
fi
echo 'Starting Stillframe and waiting for the local web app...'
port=$(sed -n 's/^PORT=\([0-9]*\)$/\1/p' /etc/stillframe.env)
port=${port:-8080}
probe=$(realpath scripts/verify-web.mjs)
cd "$base/current"
if ! systemctl restart stillframe.service ||
   ! runuser -u stillframe -- /usr/bin/node --input-type=module - "$port" < "$probe" ||
   ! systemctl is-active --quiet stillframe.service; then
  echo "Could not verify Stillframe on port $port. Check the service log on the Pi." >&2
  echo 'sudo journalctl -u stillframe.service -n 40 --no-pager' >&2
  exit 1
fi
echo "Stillframe $action complete."
echo "Open http://$(hostname -s).local:$port/"
for address in $(hostname -I); do
  if [[ $address == *.* && $address != *:* ]]; then
    echo "Or use http://$address:$port/"
  fi
done
if grep -q '^FRAME_PASSWORD=.' /etc/stillframe.env && ! grep -qx NETWORK=nm /etc/stillframe.env; then
  echo 'Preparation mode. Sign in with the original temporary password to preload media.'
  echo 'Wi-Fi changes and factory reset unlock after the owner pairs the frame and signs in.'
  echo "To view it privately on this Pi, run sudo grep '^FRAME_PASSWORD=' /etc/stillframe.env"
  echo 'After preloading, follow the gift preparation steps in README.md.'
else
  echo 'Follow any Wi-Fi setup instructions on the HDMI display.'
fi
