import tempfile
import unittest
from pathlib import Path
from prepare import version_scripts


class ScriptVersionTest(unittest.TestCase):
    def test_dependency_changes_entry_url(self):
        def build(folder, body):
            folder.mkdir()
            html = folder/'receiver.html'
            html.write_text('<script src="receiver.js"></script>')
            (folder/'receiver.js').write_text("import './codec.mjs'")
            (folder/'codec.mjs').write_text(body)
            version_scripts(folder, 'receiver')
            url = html.read_text().split('"')[1]
            self.assertEqual((folder/url).read_text(), "import './codec.mjs'")
            self.assertEqual((folder/url).with_name('codec.mjs').read_text(), body)
            return url

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first = build(root/'one', 'v1')
            self.assertEqual(first, build(root/'two', 'v1'))
            self.assertNotEqual(first, build(root/'three', 'v2'))
