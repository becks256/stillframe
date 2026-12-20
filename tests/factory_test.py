"""Exercise the actual appliance worker against an isolated filesystem."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/appliance'))
import factory
import frame_wifi


class PowerCut(Exception):
    pass


class Device:
    def __init__(self, worker, stop_at=None):
        self.worker = worker
        self.events = []
        self.stop_at = stop_at

    def show(self, phase):
        self.events.append(phase)
        if phase == self.stop_at:
            raise PowerCut()

    def stop(self):
        assert self.worker.marker.exists()
        self.show('stop')

    def owner(self):
        return os.getuid(), os.getgid()

    def renew(self):
        self.show('renew')

    def reboot(self):
        assert not self.worker.marker.exists()
        self.show('reboot')


class RestoreTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        worker = self.worker = factory.Factory(self.root)
        self.device = Device(worker)
        self.sync = patch.object(os, 'sync')
        self.sync.start()
        self.addCleanup(self.sync.stop)
        for path in (worker.runtime, worker.request.parent, worker.state, worker.data / 'media',
                     worker.data / 'previews', worker.app / 'releases/gift'):
            path.mkdir(parents=True)
        self.current = worker.app / 'current'
        self.current.symlink_to(worker.app / 'releases/gift')
        for name in factory.REQUIRED:
            path = self.current / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(b'original release')
        (self.current / '.env').write_text('private')
        (self.current / 'dist/server/.env.local').write_text('private')
        (self.current / 'node_modules/.npmrc').write_text('private')
        (worker.data / 'owner.json').write_text('private')
        (worker.data / 'previews/thumb.jpg').write_text('private')
        (worker.data / 'position.json').write_text('private')
        (worker.data / 'media/stray.mp4').write_text('private')
        item = '0e359387-594d-4d03-922d-6df9f80cc5be'
        self.photo = worker.data / 'media' / (item + '.jpg')
        self.photo.write_bytes(b'gift')
        self.catalog = json.dumps(dict(version=1, settings={'duration': 15},
            playlists=[dict(name='Family', items=[item])], playback={},
            media=[dict(id=item, ext='jpg', bytes=4)])).encode()
        worker.snapshot(self.catalog)
        self.sealed = factory.inventory(worker.image)
        (worker.data / 'catalog.json').write_text('modified')
        self.photo.write_text('changed')
        (self.current / 'dist/server/index.js').write_text('updated')
        worker.request.touch()

    def assert_reset(self):
        w = self.worker
        self.assertEqual((self.current / 'dist/server/index.js').read_bytes(), b'original release')
        self.assertEqual((self.current / 'node_modules/fastify/package.json').read_bytes(), b'original release')
        self.assertEqual((w.data / 'catalog.json').read_bytes(), self.catalog)
        self.assertEqual(self.photo.read_bytes(), b'gift')
        self.assertEqual(sorted(p.name for p in w.data.iterdir()), ['catalog.json', 'media', 'previews'])
        self.assertEqual(list((w.data / 'media').iterdir()), [self.photo])
        self.assertEqual(list((w.data / 'previews').iterdir()), [])
        self.assertEqual(factory.inventory(w.image), self.sealed)
        self.assertFalse(w.marker.exists())
        self.assertFalse(w.request.exists())

    def test_offline_restore_separates_private_state_and_preserves_factory(self):
        w = self.worker
        self.assertFalse(w.image.stat().st_mode & 0o077)
        for path in factory.files(w.image):
            self.assertNotIn(b'private', path.read_bytes())
        with self.assertRaises(ValueError):
            w.snapshot(self.catalog)
        (w.data / 'link').symlink_to(w.image)
        w.restore(self.device)
        self.assert_reset()
        self.assertEqual(self.device.events, ['stop', 'release', 'photos', 'network', 'renew', 'ready', 'reboot'])
        w.restore(self.device)
        self.assertEqual(self.device.events.count('reboot'), 1)

    def test_corrupt_or_missing_payload_never_stops_or_deletes(self):
        w = self.worker
        for path in [w.image / 'manifest.json', w.image / 'data/media' / self.photo.name,
                     w.image / 'release/dist/server/index.js', w.image / 'data/catalog.json']:
            original = path.read_bytes()
            path.write_bytes(b'corrupt')
            w.request.touch()
            w.restore(self.device)
            self.assertEqual(self.device.events, [])
            self.assertFalse(w.marker.exists())
            self.assertEqual(self.photo.read_text(), 'changed')
            self.assertEqual((w.runtime / 'error').read_text(), 'integrity')
            path.write_bytes(original)
        (w.image / 'release/package.json').unlink()
        w.request.touch()
        w.restore(self.device)
        self.assertEqual(self.device.events, [])

    def test_insufficient_space_refuses_before_marker(self):
        with patch.object(factory, 'free', return_value=0):
            self.worker.restore(self.device)
        self.assertEqual(self.device.events, [])
        self.assertFalse(self.worker.marker.exists())
        self.assertEqual(self.photo.read_text(), 'changed')
        self.assertEqual((self.worker.runtime / 'error').read_text(), 'space')

    def test_resume_without_request_after_power_cut_at_each_phase(self):
        for phase in ['stop', 'release', 'photos', 'network', 'renew', 'ready']:
            with self.subTest(phase=phase):
                self.worker.request.touch()
                with self.assertRaises(PowerCut):
                    self.worker.restore(Device(self.worker, phase))
                self.assertTrue(self.worker.marker.exists())
                self.worker.request.unlink(missing_ok=True)
                fresh = factory.Factory(self.root)
                fresh.restore(Device(fresh))
                self.assert_reset()

    def test_bad_staged_release_preserves_recipient_until_reverified(self):
        w = self.worker
        with patch.object(factory.shutil, 'copytree', side_effect=lambda src, dst: dst.mkdir()):
            with self.assertRaises(ValueError):
                w.restore(self.device)
        self.assertTrue(w.marker.exists())
        self.assertEqual(self.photo.read_text(), 'changed')
        w.restore(self.device)
        self.assert_reset()

    def test_partial_media_copy_and_corruption_during_outage(self):
        w = self.worker
        with patch.object(factory, 'copy_file', side_effect=PowerCut):
            with self.assertRaises(PowerCut):
                w.restore(self.device)
        damaged = w.image / 'data/catalog.json'
        damaged.write_text('corrupt')
        with self.assertRaises(ValueError):
            w.restore(self.device)
        self.assertTrue(w.marker.exists())
        self.assertNotIn('reboot', self.device.events)
        damaged.write_bytes(self.catalog)
        w.restore(self.device)
        self.assert_reset()


class NetworkTests(unittest.TestCase):
    def test_fixed_network_operations_and_escaping(self):
        text = frame_wifi.keyfile('a:;z', ' pa\\ss word ', False)
        self.assertIn('ssid=97;58;59;122;', text)
        self.assertIn(r'psk=\spa\\ss\sword\s', text)
        with self.assertRaises(ValueError):
            frame_wifi.keyfile('Home', 'secret12\n[connection]', False)
        for command in [{'action': 'exec'}, {'action': 'forget', 'factory': True}]:
            with self.assertRaises(ValueError):
                frame_wifi.handle(command)

    def test_network_reset_only_removes_home_and_factory_rotates_setup_secret(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(frame_wifi, 'PROFILES', Path(tmp)), \
                patch.dict(os.environ, FRAME_ID='ABCD1234'), patch.object(frame_wifi, 'nmcli', return_value=''):
            original = frame_wifi.prepare()
            frame_wifi.install('home', 'testpassword', False)
            frame_wifi.handle({'action': 'forget'})
            self.assertFalse(frame_wifi.profile(False).exists())
            self.assertEqual(original, frame_wifi.prepare())
            frame_wifi.renew()
            self.assertNotEqual(original['password'], frame_wifi.prepare()['password'])
            self.assertEqual(frame_wifi.profile(True).stat().st_mode & 0o777, 0o600)
