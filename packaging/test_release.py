import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import release


class Release(unittest.TestCase):
    def setUp(self):
        # Emulate an external lot in a disposable tree. No signing material.
        tmp = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.lot = self.root / 'lot'
        self.lot.mkdir()
        for name in release.PACKAGES:
            (self.lot / name).write_bytes(b'fake-' + name.encode())
        self.manifest = self.lot / release.SUMS
        self.signatures()
        self.calls = []
        self.change = False

    def signatures(self):
        self.manifest.write_bytes(b''.join(
            hashlib.sha256((self.lot / n).read_bytes()).hexdigest().encode()+b'  '+n.encode()+b'\n'
            for n in release.PACKAGES))

    def tool(self, command, *, env, cwd, check):
        tool = command[2] if command[1] == '-B' else command[1]
        self.calls.append(tool)
        self.assertTrue(check)
        self.assertEqual(env['GUUU_VERIFY_RELEASE'], '1')
        self.assertEqual(env['GUUU_ISOLATED_TEST'], '0')
        self.assertNotIn('GUUU_ANDROID_KEYSTORE', env)
        if tool == 'windows/verify.py':
            self.assertEqual(command[-2:], ['--binaries', self.root])
        if tool == 'packaging/verify.sh':
            if self.change:
                (self.lot / release.WEB).write_bytes(b'changed')
            folder = command[-1]
            self.assertEqual({p.name for p in folder.iterdir()}, {*release.LINUX_WEB, release.SUMS})
            self.assertEqual((folder / release.SUMS).read_bytes(), b''.join(self.manifest.read_bytes().splitlines(True)[:4]))
        if tool == 'android/verify.sh' and command[-1].read_bytes() != b'fake-guuu-android.apk':
            raise subprocess.CalledProcessError(1, command)

    def verify(self):
        # Only the external-directory check is isolated here, never in the CLI.
        with patch.object(release, 'external_lot', return_value=self.lot), \
             patch.dict(os.environ, TMPDIR=str(self.root), GUUU_ISOLATED_TEST='1', GUUU_ANDROID_KEYSTORE='synthetic'), \
             patch.object(tempfile, 'tempdir', str(self.root)), \
             patch.object(subprocess, 'run', side_effect=self.tool):
            release.verify(self.lot, self.root)

    def test_pass(self):
        self.verify()
        self.assertEqual(len(self.calls), 4)
        self.assertEqual(self.calls, ['packaging/preflight.py', 'android/verify.sh', 'windows/verify.py', 'packaging/verify.sh'])
        self.assertEqual(list(self.root.iterdir()), [self.lot])

    def test_repo(self):
        with self.assertRaisesRegex(ValueError, 'hors dépôt'):
            release.verify(self.lot, self.root)

    def test_changed_during_verification(self):
        self.change = True
        with self.assertRaisesRegex(ValueError, 'Empreinte incorrecte'):
            self.verify()

    def test_manifest(self):
        raw = self.manifest.read_bytes()
        first = raw.splitlines(True)[0]
        for data in (raw+first, raw[len(first):], raw.replace(b'  ', b' '), raw[:-1],
                     raw.replace(b'guuu-web.zip', b'../other.zip'), raw.replace(b'guuu-web.zip', b'guuu-static.zip')):
            self.manifest.write_bytes(data)
            with self.assertRaises(ValueError):
                self.verify()
        self.assertFalse(self.calls)

    def test_files(self):
        (self.lot / 'extra').touch()
        with self.assertRaises(ValueError):
            self.verify()
        (self.lot / 'extra').unlink()
        apk = self.lot / release.ANDROID
        apk.write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'Empreinte incorrecte'):
            self.verify()
        apk.rename(self.root / 'other')
        apk.symlink_to(self.root / 'other')
        with self.assertRaisesRegex(ValueError, 'indirect'):
            self.verify()
        self.assertFalse(self.calls)

    def test_android_failure_even_with_updated_sums(self):
        for value in (b'qualification', b'rc17', b'different-certificate'):
            (self.lot / release.ANDROID).write_bytes(value)
            self.signatures()
            with self.assertRaises(subprocess.CalledProcessError):
                self.verify()
            self.assertEqual(self.calls[-1], 'android/verify.sh')


if __name__ == '__main__':
    unittest.main()
