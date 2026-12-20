import io
import runpy
import unittest
from zipfile import ZipFile

from preflight import ROOT, MARK, audit, screen


def check(files, apk=False):
    with ZipFile(io.BytesIO(), 'w') as archive:
        for name, data in files.items():
            archive.writestr(name, data)
        audit(archive, apk)


class Preflight(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = runpy.run_path(str(ROOT / 'packaging/static-zip.py'))['assets']()

    def test_web(self):
        check(self.files)

    def test_camera_is_pinned(self):
        name = next(n for n in self.files if n.endswith('cast-camera.js'))
        with self.assertRaises(ValueError):
            check({**self.files, name:self.files[name].replace(b'audio:false', b'audio:true')})
        with self.assertRaises(ValueError):
            check({**self.files, 'app.js':self.files[name]})

    def test_bad_web(self):
        for name, data in [
            ('private.log', b'x'), (MARK+'name', b'x'), ('../test', b'x'),
            ('LICENSE.hash-wasm', b'fake'), ('app.js', MARK.encode('utf-16le')),
            ('app.js', b'import("https://example.invalid/x.js")'),
            ('app.js', b'navigator.mediaDevices.getUserMedia({audio:true})'),
            ('app.js', b'caches.open("media")'), ('media-sw.js', b'no-store'),
            ('index.html', self.files['index.html']+b'<script src="//example.invalid/x"></script>'),
            ('index.html', self.files['index.html'].replace(b"script-src 'self'", b'script-src *')),
        ]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                check({**self.files, name:data})

    def test_android(self):
        files = {'assets/'+k:v for k,v in self.files.items()}
        files.update({'AndroidManifest.xml':b'fake', 'classes.dex':b'fake'})
        check(files, True)
        origin = b'https://example.invalid/'
        for separator in (b'\x00', b'\x01', b'\x7f', b'\xff'):
            files['classes.dex'] = (origin + separator + b'#link=s3.' + b'x'*60 +
                                    separator + origin + b'#link=s3.' + separator + b'x'*60)
            check(files, True)
        files['classes.dex'] = b'https://example[.]invalid/#link=s3[.]([a-f0-9]{64})[.]([a-f0-9]{64})'
        check(files, True)
        for fragment in (b'#link=s3.', b'#access=', b'#pair=s3.'):
            files['classes.dex'] = b'\x00' + origin + fragment + b'x'*60 + b'\x00'
            with self.assertRaisesRegex(ValueError, 'adresse privée'):
                check(files, True)
        files['classes.dex'] = b'fake'
        files['AndroidManifest.xml'] = 'android.permission.RECORD_AUDIO'.encode('utf-16le')
        with self.assertRaisesRegex(ValueError, 'microphone'):
            check(files, True)

    def test_windows(self):
        files = {'guuu-windows.exe':b'fake', 'guuu.exe':b'fake',
                 'LICENCES.txt': b'windows-sys 0.61.2, windows-link 0.2.1\n' +
                 (ROOT / 'windows/LICENSE.windows-mit').read_bytes()+self.files['LICENSE.hash-wasm']}
        check(files)
        del files['LICENCES.txt']
        with self.assertRaises(ValueError):
            check(files)

    def test_trace(self):
        screen(b'Progression 50 %')
        for data in [MARK.encode(), b'?X-Amz-Signature='+b'a'*64,
                     b'https://example.invalid/#access='+b'x'*50]:
            with self.assertRaises(ValueError):
                screen(data)


if __name__ == '__main__':
    unittest.main()
