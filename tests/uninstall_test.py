"""Run the real uninstaller against a temporary Pi filesystem with simulated system services."""
from contextlib import ExitStack, redirect_stdout
from io import StringIO
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / 'scripts'))
import uninstall
from appliance import frame_wifi


class UninstallTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.commands = []
        self.active = []
        self.saved = ['personal-wifi', 'ethernet']
        self.state = 'inactive'
        self.output = StringIO()
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(redirect_stdout(self.output))
        stack.enter_context(patch.object(uninstall, 'run', self.command))
        self.sealed = self.put('opt/picture-frame/factory/data/media/gift.jpg', 'sealed')
        self.other = self.put('etc/NetworkManager/system-connections/personal.nmconnection')
        self.legacy = self.put('etc/systemd/system/picture-frame.service')
        self.source = self.put('home/dan/photoframe/scripts/install.sh')
        self.env = self.put('etc/stillframe.env', 'FRAME_PASSWORD=private-test-password')
        self.live = self.put('var/lib/stillframe/media/upload.jpg')
        self.catalog = self.put('var/lib/stillframe/catalog.json')
        self.owner = self.put('var/lib/stillframe/owner.json')
        self.put('usr/local/lib/stillframe/factory.py')
        self.put('run/stillframe-screen/screen.png')
        self.put('etc/tmpfiles.d/stillframe.conf')
        self.put('opt/stillframe/releases/build-sample/dist/server/index.js')
        (self.root / 'opt/stillframe/current').symlink_to('releases/build-sample')
        for name in uninstall.UNITS:
            self.put(uninstall.UNIT_DIR / name)

    def put(self, name, content='test'):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        return path

    def command(self, *args):
        self.commands.append(args)
        if args[0] == 'findmnt':
            return '/'
        if args[:2] == ('systemctl', 'show'):
            return self.state
        if args[:3] == ('nmcli', '-g', 'UUID'):
            return '\n'.join(self.active if '--active' in args else self.saved)
        if args[:4] == ('nmcli', 'connection', 'delete', 'uuid'):
            self.saved.remove(args[-1])
        return ''

    def remove(self, *answers, purge=False, preview=False):
        with patch('builtins.input', side_effect=answers):
            uninstall.uninstall(self.root, purge, preview)

    def assert_preserved(self):
        self.assertEqual(self.sealed.read_text(), 'sealed')
        for path in [self.other, self.source, self.legacy]:
            self.assertTrue(path.is_file())
        self.assertNotIn('private-test-password', self.output.getvalue())
        self.assertEqual(self.saved[:2], ['personal-wifi', 'ethernet'])

    def test_packaged_units_and_managed_uuids_match_installer(self):
        units = {f.name for f in (PROJECT / 'deploy').iterdir() if f.suffix in ('.service', '.socket', '.path')}
        self.assertEqual(set(uninstall.UNITS), units)
        self.assertEqual(set(uninstall.PROFILES.values()), {frame_wifi.SETUP, frame_wifi.HOME})

    def test_preview_and_wrong_confirmation_change_nothing(self):
        self.remove(purge=True, preview=True)
        self.assertIn(str(self.root / 'var/lib/stillframe'), self.output.getvalue())
        with self.assertRaisesRegex(RuntimeError, 'Canceled'):
            self.remove('UNINSTALL', purge=True)
        self.assertTrue(all(cmd[0] == 'findmnt' or cmd[1] == 'show' for cmd in self.commands))
        self.assertTrue(self.live.exists() and self.env.exists())
        self.assert_preserved()

    def test_preparation_mode_removes_installation_keeps_library_and_is_repeatable(self):
        self.remove('UNINSTALL')
        for path in ['opt/stillframe', 'usr/local/lib/stillframe', 'run/stillframe-screen',
                     'etc/tmpfiles.d/stillframe.conf', 'etc/stillframe.env', 'var/lib/stillframe/owner.json']:
            self.assertFalse((self.root / path).exists())
        for name in uninstall.UNITS:
            self.assertFalse((self.root / uninstall.UNIT_DIR / name).exists())
        self.assertTrue(self.live.exists() and self.catalog.exists())
        self.assertIn(('systemctl', 'disable', *uninstall.ENABLED), self.commands)
        self.assertEqual(self.commands[-1], ('systemctl', 'daemon-reload'))
        self.assertFalse(any(cmd[0] == 'nmcli' for cmd in self.commands))
        self.remove()
        self.assert_preserved()

    def test_purge_with_active_profile_requires_extra_confirmation(self):
        self.put('etc/stillframe-device')
        self.saved.extend([frame_wifi.HOME, frame_wifi.SETUP])
        self.active = [frame_wifi.HOME]
        profile = self.put('etc/NetworkManager/system-connections/stillframe-home.nmconnection',
                           frame_wifi.keyfile('home', 'private-test-password', False))
        self.live.parent.joinpath('link').symlink_to(self.sealed.parent)
        with self.assertRaisesRegex(RuntimeError, 'Canceled'):
            self.remove('PURGE', 'no', purge=True)
        self.assertTrue(self.env.exists() and profile.exists())
        self.remove('PURGE', 'DISCONNECT', purge=True)
        self.assertFalse((self.root / uninstall.DATA).exists())
        self.assertFalse(profile.exists())
        self.assertEqual(self.saved, ['personal-wifi', 'ethernet'])
        self.remove(purge=True)
        self.assert_preserved()

    def test_purge_after_incomplete_gift_preparation_preserves_personal_networks(self):
        self.put('etc/NetworkManager/system-connections/second.nmconnection')
        self.active = ['personal-wifi']
        self.remove('PURGE', purge=True)
        self.assertFalse((self.root / uninstall.DATA).exists())
        self.assertTrue((self.other.parent / 'second.nmconnection').exists())
        self.assertFalse(any(cmd[0] == 'nmcli' for cmd in self.commands))
        self.assert_preserved()

    def test_unknown_profile_at_reserved_path_is_not_deleted(self):
        profile = self.put('etc/NetworkManager/system-connections/stillframe-home.nmconnection',
                           '[connection]\nuuid=private\n')
        with self.assertRaisesRegex(RuntimeError, 'Unexpected Wi-Fi profile'):
            self.remove('PURGE', purge=True)
        self.assertTrue(profile.exists() and self.live.exists())
        self.assert_preserved()

    def test_pending_request_marker_or_active_worker_prevents_uninstall(self):
        for name in ['run/stillframe-request/restore', 'var/lib/stillframe-reset/in-progress']:
            marker = self.put(name)
            with self.assertRaisesRegex(RuntimeError, 'pending'):
                self.remove('PURGE', purge=True)
            self.assertTrue(marker.exists())
            marker.unlink()
        self.state = 'activating'
        with self.assertRaisesRegex(RuntimeError, 'running'):
            self.remove('PURGE', purge=True)
        self.assertTrue(self.env.exists())
        self.assert_preserved()

    def test_reset_racing_with_shutdown_keeps_watcher_and_files(self):
        def request_on_stop(*args):
            if args == ('systemctl', 'stop', 'stillframe.service'):
                self.put('run/stillframe-request/restore')
            return self.command(*args)
        with patch.object(uninstall, 'run', request_on_stop), self.assertRaisesRegex(RuntimeError, 'pending'):
            self.remove('PURGE', purge=True)
        self.assertNotIn(('systemctl', 'stop', 'stillframe-restore.path'), self.commands)
        self.assertTrue(self.live.exists() and self.env.exists())
        self.assert_preserved()

    def test_stop_failure_keeps_installation_intact(self):
        def fail_stop(*args):
            if args[:2] == ('systemctl', 'stop'):
                raise subprocess.CalledProcessError(1, args)
            return self.command(*args)
        with patch.object(uninstall, 'run', fail_stop), self.assertRaises(subprocess.CalledProcessError):
            self.remove('PURGE', purge=True)
        self.assertTrue(self.live.exists() and self.env.exists())
        self.assert_preserved()

    def test_refuses_redirected_paths_and_nested_mounts(self):
        def mounted(*args):
            return str(self.live.parent) if args[0] == 'findmnt' else self.command(*args)
        with patch.object(uninstall, 'run', mounted), self.assertRaisesRegex(RuntimeError, 'Unmount'):
            self.remove('PURGE', purge=True)
        data = self.root / uninstall.DATA
        data.rename(data.with_name('original'))
        data.symlink_to(self.root / uninstall.FACTORY)
        with self.assertRaisesRegex(RuntimeError, 'symbolic link'):
            self.remove('PURGE', purge=True)
        self.assert_preserved()
