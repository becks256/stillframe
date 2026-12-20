"""Offline Stillframe image creation and restartable restoration. No caller-supplied paths."""
import hashlib
import json
import os
from pathlib import Path
import pwd
import grp
import re
import shutil
import stat
import subprocess
import sys
import tempfile

import frame_wifi

RESERVE = 128 * 1024 * 1024
MEDIA = re.compile(r'[0-9a-f-]{36}\.(jpg|png|webp|gif|mp4|webm)')
REQUIRED = ('package.json', 'dist/server/index.js', 'dist/shared/schema.js',
            'dist/web/index.html', 'node_modules/fastify/package.json')


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def atomic(path, data, mode=0o600):
    temp = path.with_suffix('.new')
    with temp.open('wb') as out:
        os.fchmod(out.fileno(), mode)
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    temp.replace(path)
    sync_dir(path.parent)


def sync_dir(path):
    fd = os.open(path, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def regular(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError('Expected a private regular file')
    return info.st_size


def files(directory):
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError('Expected a directory')
    for path in directory.iterdir():
        if path.is_symlink():
            raise ValueError('Links are not allowed in a factory image')
        if path.is_dir():
            yield from files(path)
        else:
            regular(path)
            yield path


def inventory(directory):
    return {str(path.relative_to(directory)): [regular(path), digest(path)] for path in files(directory)}


def copy_file(source, target, mode=0o644):
    regular(source)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    target.chmod(mode)


def copy_release(source, target):
    # Only installed, compiled entry points and runtime dependencies are eligible.
    copy_file(source / 'package.json', target / 'package.json')
    for part in ('dist/server', 'dist/shared', 'dist/web', 'node_modules'):
        directory = source / part
        if directory.is_symlink() or not directory.is_dir():
            raise ValueError('Invalid release directory')
        for base, folders, names in os.walk(directory):
            base = Path(base)
            folders[:] = [d for d in folders if d not in {'.git', '.ssh', '.bin', '.aws'}]
            if any((base / d).is_symlink() for d in folders):
                raise ValueError('Unexpected release link')
            for name in names:
                if name.startswith(('.env', 'id_rsa', 'id_ed25519', 'id_ecdsa')) or name in {
                        '.npmrc', '.package-lock.json', 'authorized_keys', 'known_hosts'}:
                    continue
                path = base / name
                destination = target / path.relative_to(source)
                copy_file(path, destination)
                if digest(path) != digest(destination):
                    raise ValueError('Release copy differs from original')


def check_layout(image):
    release = image / 'release'
    for name in REQUIRED:
        regular(release / name)
    catalog = json.loads((image / 'data/catalog.json').read_bytes())
    if set(catalog) != {'version', 'media', 'playlists', 'settings', 'playback'} or catalog['version'] != 1:
        raise ValueError('Unsupported gift catalog')
    expected = {'catalog.json'}
    for item in catalog['media']:
        name = f"{item['id']}.{item['ext']}"
        if not MEDIA.fullmatch(name) or regular(image / 'data/media' / name) != item['bytes']:
            raise ValueError('Invalid gift file')
        expected.add('media/' + name)
    if expected != {str(path.relative_to(image / 'data')) for path in files(image / 'data')}:
        raise ValueError('Unexpected mutable data')


def validate(image):
    if image.is_symlink() or set(os.listdir(image)) != {'release', 'data', 'manifest.json', 'manifest.sha256'}:
        raise ValueError('Incomplete factory image')
    manifest = image / 'manifest.json'
    checksum = image / 'manifest.sha256'
    regular(manifest)
    regular(checksum)
    if checksum.read_text() != digest(manifest):
        raise ValueError('Damaged manifest')
    record = json.loads(manifest.read_bytes())
    if record.get('version') != 1 or record.get('algorithm') != 'sha256':
        raise ValueError('Unsupported manifest')
    # Never interpret manifest keys as filesystem paths.
    for part in ('release', 'data'):
        if inventory(image / part) != record[part]:
            raise ValueError('Factory checksum mismatch')
    check_layout(image)
    return record


def needed(entries):
    return sum(((size + 4095) // 4096 + 1) * 4096 for size, _ in entries.values())


def free(path):
    return shutil.disk_usage(path).free


class Factory:
    def __init__(self, root=Path('/')):
        self.image = root / 'opt/picture-frame/factory'
        self.app = root / 'opt/stillframe'
        self.data = root / 'var/lib/stillframe'
        self.state = root / 'var/lib/stillframe-reset'
        self.marker = self.state / 'in-progress'
        self.request = root / 'run/stillframe-request/restore'
        self.runtime = root / 'run/stillframe-restore'
        self.stage = self.app / 'releases/.factory-stage'
        self.release = self.app / 'releases/factory'

    def snapshot(self, catalog):
        if self.image.exists() or self.image.is_symlink() or self.marker.exists():
            raise ValueError('Refusing to replace the protected image or interrupt a reset')
        self.image.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        # A temporary sibling is published only after a complete second read.
        work = Path(tempfile.mkdtemp(prefix='.snapshot-', dir=self.image.parent))
        try:
            copy_release((self.app / 'current').resolve(strict=True), work / 'release')
            media = self.data / 'media'
            if media.is_symlink() or self.data.is_symlink():
                raise ValueError('Invalid media directory')
            (work / 'data/media').mkdir(parents=True)
            (work / 'data/catalog.json').write_bytes(catalog)
            for item in json.loads(catalog)['media']:
                name = f"{item['id']}.{item['ext']}"
                if not MEDIA.fullmatch(name):
                    raise ValueError('Invalid original name')
                source = media / name
                target = work / 'data/media' / name
                copy_file(source, target, 0o600)
                if digest(source) != digest(target):
                    raise ValueError('Gift copy differs from original')
            check_layout(work)
            record = dict(version=1, algorithm='sha256', release=inventory(work / 'release'),
                          data=inventory(work / 'data'))
            manifest = work / 'manifest.json'
            manifest.write_text(json.dumps(record, sort_keys=True))
            (work / 'manifest.sha256').write_text(digest(manifest))
            validate(work)
            self.check_space(record)
            os.sync()
            work.rename(self.image)
            sync_dir(self.image.parent)
        finally:
            if work.exists():
                shutil.rmtree(work)

    def check_space(self, record):
        # The normal installation puts both paths on one SD partition. Count only
        # regular, single-link originals we can actually free after staging.
        required = needed(record['release']) + RESERVE
        same = self.app.stat().st_dev == self.data.stat().st_dev
        media = self.data / 'media'
        reclaim = 0
        if media.is_dir() and not media.is_symlink():
            for path in media.iterdir():
                info = path.lstat()
                if stat.S_ISREG(info.st_mode) and info.st_nlink == 1:
                    reclaim += info.st_blocks * 512
        if free(self.app) < required or free(self.data) + reclaim < needed(record['data']) + (required if same else RESERVE):
            raise BufferError('Insufficient restore space')

    def stage_release(self, record, resuming):
        if self.stage.exists():
            shutil.rmtree(self.stage)
        # After a power cut the verified release may already occupy the staging space.
        if not (resuming and self.release.is_dir() and inventory(self.release) == record['release']):
            shutil.copytree(self.image / 'release', self.stage)
            if inventory(self.stage) != record['release']:
                raise ValueError('Staged release failed verification')
            for folder, _, _ in os.walk(self.stage):
                Path(folder).chmod(0o755)
            os.sync()
            if self.release.exists():
                shutil.rmtree(self.release)
            self.stage.rename(self.release)
        link = self.app / '.factory-link'
        link.unlink(missing_ok=True)
        link.symlink_to(self.release)
        link.replace(self.app / 'current')
        sync_dir(self.release.parent)
        sync_dir(self.app)

    def restore_data(self, record, uid, gid):
        if self.data.is_symlink() or self.data.resolve() != self.data:
            raise ValueError('Unexpected data path')
        # No user process runs during this step. Never traverse a recipient link.
        for path in self.data.iterdir():
            if path.is_symlink() or not path.is_dir():
                path.unlink()
            else:
                shutil.rmtree(path)
        for subdir, mode in [('media', 0o750), ('previews', 0o700)]:
            path = self.data / subdir
            path.mkdir()
            os.chown(path, uid, gid)
            path.chmod(mode)
        source = self.image / 'data'
        for path in files(source):
            target = self.data / path.relative_to(source)
            copy_file(path, target, 0o600 if path.name == 'catalog.json' else 0o640)
            os.chown(target, uid, gid)
        if inventory(self.data) != record['data']:
            raise ValueError('Restored gift failed verification')

    def restore(self, device):
        pending = self.marker.exists()
        if not pending and not self.request.is_file():
            return
        if pending:
            device.stop()
            device.show('checking')
        try:
            record = validate(self.image)
            identity = digest(self.image / 'manifest.json').encode()
            if pending:
                if self.marker.read_bytes() != identity:
                    raise ValueError('Reset image changed')
            else:
                self.check_space(record)
        except Exception as error:
            if pending:
                raise
            atomic(self.runtime / 'error', b'space' if isinstance(error, BufferError) else b'integrity', 0o644)
            self.request.unlink(missing_ok=True)
            return
        if not pending:
            atomic(self.marker, identity)
            device.stop()
        self.request.unlink(missing_ok=True)
        device.show('release')
        self.stage_release(record, resuming=pending)
        device.show('photos')
        self.restore_data(record, *device.owner())
        device.show('network')
        device.renew()
        os.sync()
        device.show('ready')
        self.marker.unlink()
        sync_dir(self.state)
        device.reboot()


def systemctl(*args):
    subprocess.run(['/usr/bin/systemctl', *args], check=True, timeout=90)


class Device:
    def stop(self):
        systemctl('stop', 'stillframe.service', 'stillframe-mpv.service', 'stillframe-network.socket')
        # Drain any transient network helper before rotating the two profiles.
        systemctl('stop', 'stillframe-network@*.service')

    def show(self, step):
        # Independent DRM player uses only these trusted, pre-rendered cards.
        source = Path('/usr/local/lib/stillframe') / (step + '.png')
        try:
            atomic(Path('/run/stillframe-restore/progress.png'), source.read_bytes(), 0o644)
            systemctl('restart', 'stillframe-progress.service')
        except (OSError, subprocess.SubprocessError):
            print('Progress display unavailable', file=sys.stderr)

    def owner(self):
        return pwd.getpwnam('stillframe').pw_uid, grp.getgrnam('stillframe-media').gr_gid

    def renew(self):
        frame_wifi.renew()

    def reboot(self):
        try:
            systemctl('--no-block', 'reboot')
        except subprocess.SubprocessError:
            # The restored system is already consistent if reboot is inhibited.
            systemctl('stop', 'stillframe-progress.service')
            systemctl('start', 'stillframe-network.socket', 'stillframe-mpv.service', 'stillframe.service')
            raise


if __name__ == '__main__':
    if os.geteuid() != 0:
        sys.exit('Run via the installed appliance services.')
    os.umask(0o077)
    factory = Factory()
    if sys.argv[1:] == ['snapshot']:
        catalog = subprocess.check_output(['/usr/sbin/runuser', '-u', 'stillframe', '--',
                                           '/usr/bin/node', 'dist/server/export-gift.js'],
                                          cwd=factory.app / 'current')
        factory.snapshot(catalog)
    elif sys.argv[1:] == ['verify']:
        factory.check_space(validate(factory.image))
    elif sys.argv[1:] == ['restore']:
        device = Device()
        try:
            factory.restore(device)
        except Exception:
            if factory.marker.exists():
                device.show('retry')
            raise
    else:
        sys.exit('Expected snapshot, verify or restore')
