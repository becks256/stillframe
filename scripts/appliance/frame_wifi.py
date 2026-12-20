"""Private NetworkManager operations for a single dedicated radio."""
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys

PROFILES = Path('/etc/NetworkManager/system-connections')
HOME = 'b9176b42-0862-4bfe-92e0-9bbecd1051b2'
SETUP = '99666b4d-bd32-4413-9b35-39d45fcdd607'


def nmcli(*args):
    return subprocess.run(['/usr/bin/nmcli', '--wait', '30', *args], check=True,
                          stdin=subprocess.DEVNULL, capture_output=True, timeout=35,
                          env={'LC_ALL': 'C.UTF-8', 'PATH': '/usr/bin:/bin'}).stdout.decode()


def profile(ap):
    return PROFILES / ('stillframe-setup.nmconnection' if ap else 'stillframe-home.nmconnection')


def keyfile(ssid, password, ap):
    if not re.fullmatch(r'[^\x00-\x1f\x7f]+', ssid) or len(ssid.encode()) > 32:
        raise ValueError('Invalid network name')
    if not re.fullmatch(r'[ -~]{8,63}|[a-fA-F0-9]{64}', password):
        raise ValueError('Invalid passphrase')
    # Decimal bytes preserve punctuation and leading spaces without introducing keys.
    encoded = ''.join(f'{byte};' for byte in ssid.encode())
    psk = password.replace('\\', '\\\\').replace(' ', '\\s')
    return '\n'.join([
        '[connection]', 'type=wifi', 'interface-name=wlan0', 'autoconnect=false',
        'id=stillframe-' + ('setup' if ap else 'home'), 'uuid=' + (SETUP if ap else HOME),
        '[wifi]', 'ssid=' + encoded, 'mode=ap\nband=bg' if ap else 'mode=infrastructure\nhidden=true',
        '[wifi-security]', 'key-mgmt=wpa-psk', 'proto=rsn;', 'psk=' + psk,
        '[ipv4]', 'may-fail=false', 'method=shared\naddress1=10.42.0.1/24' if ap else 'method=auto',
        '[ipv6]', 'method=disabled', '',
    ])


def install(ssid, password, ap):
    data = keyfile(ssid, password, ap)
    path = profile(ap)
    temp = path.with_suffix('.tmp')
    temp.unlink(missing_ok=True)
    with temp.open('x') as out:
        os.fchmod(out.fileno(), 0o600)
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    temp.replace(path)
    nmcli('connection', 'load', str(path))


def remove(ap):
    uuid = SETUP if ap else HOME
    if uuid in nmcli('-g', 'UUID', 'connection', 'show').splitlines():
        nmcli('connection', 'delete', 'uuid', uuid)
    path = profile(ap)
    for file in (path, path.with_suffix('.tmp'), Path(str(path) + '.tmp')):
        file.unlink(missing_ok=True)


def prepare():
    identity = os.environ['FRAME_ID']
    if not re.fullmatch('[A-F0-9]{8}', identity):
        raise ValueError('Invalid frame identity')
    ssid = 'PictureFrame-' + identity
    path = profile(True)
    existing = path.read_text() if path.exists() else ''
    match = re.search(r'^psk=([0-9a-f]{16})$', existing, re.MULTILINE)
    password = match[1] if match else secrets.token_hex(8)
    install(ssid, password, True)
    return {'ssid': ssid, 'password': password}


def renew():
    remove(False)
    remove(True)
    prepare()


def activate(uuid):
    nmcli('connection', 'up', 'uuid', uuid, 'ifname', 'wlan0')


def handle(command):
    if command == {'action': 'hotspot'}:
        credentials = prepare()
        try:
            nmcli('device', 'disconnect', 'wlan0')
        except subprocess.CalledProcessError:
            pass
        try:
            scan = nmcli('-t', '-e', 'no', '-f', 'SSID,SIGNAL', 'device', 'wifi',
                         'list', 'ifname', 'wlan0', '--rescan', 'yes')
        except subprocess.SubprocessError:
            scan = ''
        activate(SETUP)
        return dict(credentials, scan=scan)
    if command == {'action': 'reconnect'}:
        activate(HOME)
    elif command == {'action': 'forget'}:
        remove(False)
    elif set(command) == {'action', 'credentials'} and command['action'] == 'join':
        credentials = command['credentials']
        if set(credentials) != {'ssid', 'password'}:
            raise ValueError()
        nmcli('connection', 'down', 'uuid', SETUP)
        try:
            install(credentials['ssid'], credentials['password'], False)
            activate(HOME)
        except Exception:
            remove(False)
            raise
    else:
        raise ValueError()


if __name__ == '__main__':
    os.umask(0o077)
    try:
        if sys.argv[1:] == ['--renew']:
            renew()
        else:
            result = handle(json.loads(sys.stdin.buffer.readline(2048)))
            print(json.dumps({'ok': True, 'hotspot': result}))
    except Exception:
        # Keep subprocess and request payloads out of logs and error responses.
        if len(sys.argv) > 1:
            sys.exit('Unable to initialize setup Wi-Fi')
        print('{"ok":false}')
