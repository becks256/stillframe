"""Remove the packaged Stillframe installation on a dedicated Pi."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys

UNIT_DIR = Path('etc/systemd/system')
ENABLED = ('stillframe.service', 'stillframe-restore.path', 'stillframe-network.socket',
           'stillframe-mpv.service', 'stillframe-portal.service')
UNITS = ENABLED + ('stillframe-network@.service', 'stillframe-progress.service', 'stillframe-restore.service')
FACTORY = Path('opt/picture-frame/factory')
DATA = Path('var/lib/stillframe')
PROFILE_DIR = Path('etc/NetworkManager/system-connections')
TREES = ('opt/stillframe', 'usr/local/lib/stillframe', 'run/stillframe-screen',
         'run/stillframe-mpv', 'run/stillframe-request', 'run/stillframe-restore')
FILES = ('etc/stillframe.env', 'etc/stillframe.env.tmp', 'etc/stillframe-device',
         'etc/stillframe-device.tmp', 'etc/stillframe-portal.nft', 'etc/tmpfiles.d/stillframe.conf',
         'etc/avahi/services/stillframe.service', 'etc/NetworkManager/dnsmasq-shared.d/stillframe.conf',
         'run/stillframe-network.sock')
PROFILES = {
    'stillframe-setup': '99666b4d-bd32-4413-9b35-39d45fcdd607',
    'stillframe-home': 'b9176b42-0862-4bfe-92e0-9bbecd1051b2',
}


def run(*args):
    return subprocess.run(args, check=True, text=True, stdout=subprocess.PIPE,
                          env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LC_ALL': 'C'}).stdout.strip()


def check_restore(root):
    for name in ('var/lib/stillframe-reset/in-progress', 'run/stillframe-request/restore'):
        if os.path.lexists(root / name):
            raise RuntimeError('A factory restore is pending. Leave the Pi powered on.')
    if (root / UNIT_DIR / 'stillframe-restore.service').exists():
        state = run('systemctl', 'show', '--property=ActiveState', '--value', 'stillframe-restore.service')
        if state not in ('inactive', 'failed'):
            raise RuntimeError('The restore service is running. Wait for it to finish.')


def check_paths(root, trees, files):
    # Never descend through redirected installation directories or nested mounts.
    directories = {root / FACTORY, root / DATA, *trees, *(file.parent for file in files)}
    for path in directories:
        if path.resolve() != path:
            raise RuntimeError(f'Unexpected symbolic link in {path}. Check the installation first.')
    for mount in run('findmnt', '--raw', '--noheadings', '--output', 'TARGET').splitlines():
        if any(Path(mount).is_relative_to(path) for path in trees):
            raise RuntimeError(f'Unmount {mount} before uninstalling.')


def stop_services(root):
    units = [unit for unit in ENABLED if (root / UNIT_DIR / unit).exists()]
    # Stop new HTTP requests first, then check for a reset submitted during confirmation.
    if 'stillframe.service' in units:
        run('systemctl', 'stop', 'stillframe.service')
    check_restore(root)
    if 'stillframe-restore.path' in units:
        run('systemctl', 'stop', 'stillframe-restore.path')
        check_restore(root)
    if 'stillframe-network.socket' in units:
        run('systemctl', 'stop', 'stillframe-network.socket')
    if (root / UNIT_DIR / 'stillframe-network@.service').exists():
        run('systemctl', 'stop', 'stillframe-network@*.service')
    for unit in ('stillframe-progress.service', 'stillframe-mpv.service', 'stillframe-portal.service'):
        if (root / UNIT_DIR / unit).exists():
            run('systemctl', 'stop', unit)
    if units:
        run('systemctl', 'disable', *units)


def removal_paths(root, purge):
    trees = [root / name for name in TREES]
    files = [root / name for name in FILES] + [root / UNIT_DIR / unit for unit in UNITS]
    if purge:
        trees.append(root / DATA)
    else:
        for name in ('owner.json', 'reset.json', 'position.json'):
            files.extend([root / DATA / name, root / DATA / (name + '.tmp')])

    for name in PROFILES:
        path = root / PROFILE_DIR / (name + '.nmconnection')
        files.extend([path, path.with_suffix('.tmp'), path.with_suffix('.nmconnection.tmp')])
    return trees, files


def check_profiles(root):
    for name, uuid in PROFILES.items():
        path = root / PROFILE_DIR / (name + '.nmconnection')
        if path.is_symlink() or (path.exists() and ('uuid=' + uuid) not in path.read_text().splitlines()):
            raise RuntimeError(f'Unexpected Wi-Fi profile in {path}. Leaving it untouched.')


def managed_wifi_active():
    active = run('nmcli', '-g', 'UUID', 'connection', 'show', '--active').splitlines()
    return any(uuid in active for uuid in PROFILES.values())


def uninstall(root, purge, dry_run):
    trees, files = removal_paths(root, purge)
    check_paths(root, trees, files)
    check_restore(root)
    check_profiles(root)
    present = [path for path in trees + files if os.path.lexists(path)]
    if not present:
        print('No installed Stillframe files to remove. The factory snapshot is untouched.')
        return
    managed = (root / 'etc/stillframe-device').exists() or any(path.parent == root / PROFILE_DIR for path in present)
    disconnect = managed and managed_wifi_active()
    print('Stop and disable Stillframe. Remove the app, helpers, credentials and managed Wi-Fi profiles.')
    print('Keep the factory snapshot, source checkout, OS accounts, packages and personal Wi-Fi profiles.')
    print('DELETE the live library, including all uploads, playlists and settings.' if purge else
          'Keep the live library, playlists and display settings for reinstallation.')
    if disconnect:
        print('An active Stillframe Wi-Fi connection will disconnect. Use Ethernet or the local console.')
    if dry_run:
        for path in present:
            print('Would remove', path)
        print('Preview only. Nothing changed.')
        return

    word = 'PURGE' if purge else 'UNINSTALL'
    if input(f'Type {word} to continue: ') != word:
        raise RuntimeError('Canceled. Nothing changed.')

    if disconnect and input('Type DISCONNECT to continue: ') != 'DISCONNECT':
        raise RuntimeError('Canceled. Nothing changed.')

    check_restore(root)
    stop_services(root)
    check_paths(root, trees, files)
    check_profiles(root)
    if managed:
        if not disconnect and managed_wifi_active():
            raise RuntimeError('Wi-Fi changed. Rerun over Ethernet or from the local console.')
        saved = run('nmcli', '-g', 'UUID', 'connection', 'show').splitlines()
        for uuid in PROFILES.values():
            if uuid in saved:
                run('nmcli', 'connection', 'delete', 'uuid', uuid)

    for path in trees:
        if path.exists():
            shutil.rmtree(path)
    for path in files:
        path.unlink(missing_ok=True)
    reset_dir = root / 'var/lib/stillframe-reset'
    if reset_dir.is_dir() and not any(reset_dir.iterdir()):
        reset_dir.rmdir()
    run('systemctl', 'daemon-reload')
    print('Stillframe uninstalled. The factory snapshot is untouched.')


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--dry-run', action='store_true', help='preview removal without making changes')
    parser.add_argument('--purge', action='store_true', help='also erase the live library and settings')
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error('Run with sudo bash scripts/uninstall.sh')
    try:
        uninstall(Path('/'), args.purge, args.dry_run)
    except (OSError, RuntimeError, subprocess.CalledProcessError, EOFError, KeyboardInterrupt) as error:
        sys.exit(f'Uninstall stopped. {error or "Interrupted."}')


if __name__ == '__main__':
    main()
