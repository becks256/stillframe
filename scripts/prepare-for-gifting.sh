#!/usr/bin/env bash
# Finalize a staged, dedicated Pi. The next boot starts phone setup.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
[[ $EUID == 0 ]] || { echo 'Run with sudo bash scripts/prepare-for-gifting.sh.' >&2; exit 1; }
base=/opt/stillframe/current
envfile=/etc/stillframe.env
identity=/etc/stillframe-device
trap 'echo "Gift preparation stopped at line $LINENO. Do not power off yet. Check the error above." >&2' ERR
[[ -f /usr/local/lib/stillframe/frame_wifi.py && -f $base/dist/server/index.js && -f $envfile ]] || { echo 'Run scripts/install.sh first.' >&2; exit 1; }
[[ ! -e /var/lib/stillframe-reset/in-progress && ! -e /run/stillframe-request/restore ]] ||
  { echo 'A factory restore is in progress. Leave the Pi powered on.' >&2; exit 1; }
echo 'Verifying the sealed factory copy and available storage...'
/usr/bin/python3 -EsB /usr/local/lib/stillframe/factory.py verify
echo 'Checking the Wi-Fi adapter and saved profiles...'
for tool in nmcli hostnamectl /usr/sbin/nft /usr/sbin/dnsmasq; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
if systemctl is-enabled --quiet picture-frame.service 2>/dev/null; then
  echo 'Use scripts/activate.sh to migrate the legacy player first.' >&2
  exit 1
fi
grep -Fxq PORT=8080 "$envfile" && grep -Fxq HOST=0.0.0.0 "$envfile" &&
  grep -Fxq PLAYER=mpv "$envfile" && grep -Fxq DATA_DIR=/var/lib/stillframe "$envfile" ||
  { echo 'Use the packaged HOST, PORT, PLAYER and DATA_DIR for setup.' >&2; exit 1; }
systemctl enable --now NetworkManager.service avahi-daemon.service
nmcli radio wifi on
nmcli device show wlan0 >/dev/null
# Remove only the two appliance profiles automatically. An unrelated OS profile
# may be in use for administration and must never travel with a gift.
profiles=$(nmcli -t -f UUID,TYPE connection show)
if grep -E ':(802-11-wireless|wifi)$' <<< "$profiles" |
    grep -Ev '^(99666b4d-bd32-4413-9b35-39d45fcdd607|b9176b42-0862-4bfe-92e0-9bbecd1051b2):' >/dev/null; then
  echo 'Gift preparation stopped. Personal Wi-Fi profiles are still saved on the Pi.' >&2
  echo 'Connect over Ethernet before removing them. List profiles with nmcli -f NAME,UUID,TYPE connection show.' >&2
  echo 'Then rerun this script. The sealed copy is unchanged.' >&2
  exit 1
fi
echo 'Preparing the frame identity and setup hotspot...'
umask 077
if [[ ! -e $identity ]]; then
  id=$(openssl rand -hex 4 | tr '[:lower:]' '[:upper:]')
  echo "FRAME_ID=$id" > "$identity.tmp"
  mv "$identity.tmp" "$identity"
fi
id=$(sed -n 's/^FRAME_ID=//p' "$identity")
[[ $id =~ ^[0-9A-F]{8}$ ]] || { echo 'Invalid frame ID in /etc/stillframe-device.' >&2; exit 1; }
host="pictureframe-${id,,}"
install -d -m 0755 /etc/NetworkManager/dnsmasq-shared.d
install -m 0644 deploy/stillframe.dnsmasq /etc/NetworkManager/dnsmasq-shared.d/stillframe.conf
install -m 0644 deploy/stillframe.avahi /etc/avahi/services/stillframe.service
systemctl stop stillframe.service stillframe-mpv.service stillframe-network.socket
systemctl stop 'stillframe-network@*.service'
FRAME_ID="$id" /usr/bin/python3 -EsB /usr/local/lib/stillframe/frame_wifi.py --renew
# Only the preloader's credentials, network intent and last cursor are mutable here.
rm -f /var/lib/stillframe/{owner,position,reset}.json{,.tmp}
hostnamectl set-hostname "$host"
sed -i -E "s/^127\\.0\\.1\\.1[[:space:]].*/127.0.1.1 $host/" /etc/hosts
sed -e '/^FRAME_PASSWORD=/d' -e '/^NETWORK=/d' "$envfile" > "$envfile.tmp"
echo NETWORK=nm >> "$envfile.tmp"
mv "$envfile.tmp" "$envfile"
echo 'Enabling automatic startup...'
units=(stillframe-mpv.service stillframe.service stillframe-network.socket stillframe-portal.service stillframe-restore.path)
systemctl enable "${units[@]}"
for unit in "${units[@]}"; do
  systemctl is-enabled --quiet "$unit" || { echo "Gift preparation stopped. $unit is not enabled." >&2; exit 1; }
done
grep -Fxq NETWORK=nm "$envfile" || { echo 'Gift preparation stopped. Network setup is disabled.' >&2; exit 1; }
echo "Prepared PictureFrame-$id. Powering off. Disconnect Ethernet after shutdown."
systemctl poweroff
