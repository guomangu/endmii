"""Contrôle du paquet statique sans navigateur ni service distant."""
from pathlib import Path
import subprocess
import hashlib
import re
import sys
import tempfile
import unittest
from legal_files import files as legal_files
from xml.etree import ElementTree
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "packaging/static-zip.py"


class StaticZipTest(unittest.TestCase):
    def run_script(self, *args, success=True):
        result = subprocess.run([sys.executable, SCRIPT, *args], cwd=ROOT, capture_output=True)
        self.assertEqual(result.returncode == 0, success, result.stderr.decode())
        return result.stdout.decode()

    def test_shared_client_version(self):
        manifest = ElementTree.parse(ROOT / "android/AndroidManifest.xml").getroot()
        android = "{http://schemas.android.com/apk/res/android}"
        version = manifest.attrib[android + "versionName"]
        html = (ROOT / "portable/index.html").read_text(encoding="utf-8")
        worker = (ROOT / "portable/media-sw.js").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r'<meta name="guuu-version" content="([^"]+)"', html), [version])
        self.assertIn(f"// Worker version {version}.", worker)
        if "-rc" in version:
            self.assertEqual(manifest.attrib[android + "versionCode"], version.rsplit("-rc", 1)[1])

        verifier = (ROOT / "android/verify.sh").read_text(encoding="utf-8")
        code = manifest.attrib[android + "versionCode"]
        self.assertIn(f"versionCode='{code}' versionName='{version}'", verifier)
        self.assertIn(f'<meta name="guuu-version" content="{version}"', verifier)

    def test_linux_package_revision(self):
        rpm = (ROOT / "packaging/rpm.sh").read_text(encoding="utf-8")
        deb = (ROOT / "packaging/deb.sh").read_text(encoding="utf-8")
        revision, = re.findall(r"^Release: (\d+)\.fc\d+$", rpm, re.M)
        self.assertEqual(re.findall(r"^Version: \$version-(\d+)$", deb, re.M), [revision])

    def check_rc58_graph(self, archive, expected, prefix):
        self.assertEqual(len(archive.namelist()), 146)
        self.assertFalse(any(re.search(r"(?:^|/)(?:team/|documents/|(?:g[0-9a-f]{20}-)?lab\.js$|drive-lab\.html$)", name)
                             for name in archive.namelist()))
        # Derive the namespace from the actual sources, never a published ZIP hash.
        graph = hashlib.sha256(b"GUUU-static-v1\0")
        for name in expected:
            source = (ROOT / "portable" / name).read_bytes()
            graph.update(name.encode() + b"\0" + hashlib.sha256(source).digest())
        self.assertEqual(prefix, "g" + graph.hexdigest()[:20] + "-")
        html = archive.read("index.html").decode()
        self.assertNotIn("data-drive-lab", html)
        self.assertEqual(re.findall(r"<script\b[^>]*>", html, re.I),
                         [f'<script type="module" src="./{prefix}{name}.js">'
                          for name in ("app", "accounts", "appearance")])

        # The only unshipped dependencies are two deferred imports behind the
        # explicit loopback entry point. No distributed module calls that entry.
        for name in archive.namelist():
            if not name.endswith(".js"):
                continue
            js = archive.read(name).decode()
            if name == prefix + "app.js":
                self.assertEqual(js.count("installDriveLab"), 1)
                start = js.index("export async function installDriveLab()")
                guard = js.index("!driveLabPage()", start)
                for condition in ("location.protocol==='http:'", "location.hostname==='127.0.0.1'",
                                  "location.href===location.origin+'/drive-lab.html'",
                                  "import.meta.url===location.origin+'/app.js'",
                                  "script.dataset.driveLab==='v1'"):
                    self.assertIn(condition, js[:start])
                for module in ("drive-panel", "drive-copy"):
                    lazy = f"import('./documents/{module}.js')"
                    self.assertEqual(js.count(lazy), 1)
                    self.assertGreater(js.index(lazy), guard)
                    js = js.replace(lazy, "")
            else:
                self.assertNotIn("installDriveLab", js)
            self.assertNotRegex(js, r"""[\x22\x27`]\./(?:team/|documents/|lab\.js)""")

    def test_assets_and_reproducibility(self):
        target = ROOT / "target"
        target.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=target) as folder:
            first, second = (Path(folder) / name for name in ("first.zip", "second.zip"))
            report = self.run_script(first)
            self.assertIn(hashlib.sha256(first.read_bytes()).hexdigest(), report)
            self.assertIn(subprocess.check_output(
                ["git", "rev-parse", "HEAD:portable"], cwd=ROOT, text=True).strip(), report)
            subprocess.run(["bash", ROOT / "packaging/web.sh", folder], check=True, cwd=ROOT)
            self.assertEqual((Path(folder) / "guuu-web.zip").read_bytes(), first.read_bytes())
            self.assertFalse(list(Path(folder).glob("*.tar.gz")))
            self.run_script(second)
            self.assertEqual(first.read_bytes(), second.read_bytes())
            self.run_script("--verify", first)
            self.run_script(first, success=False)
            names = subprocess.check_output(
                ["git", "ls-tree", "--name-only", "HEAD:portable"], cwd=ROOT, text=True
            ).splitlines()
            expected = sorted(n for n in names if n == "LICENSE.hash-wasm" or n.endswith((".js", ".css", ".png", ".webmanifest", ".html")))
            with ZipFile(first) as archive:
                self.assertGreater(archive.getinfo("index.html").date_time[0], 1980)
                for asset in ("pub-ui.js", "pub-destination.js", "publication.js"):
                    self.assertIn(asset, expected)
                html = archive.read("index.html")
                prefix = re.search(rb'src="\./(g[0-9a-f]{20}-)app\.js"', html)[1].decode()
                self.check_rc58_graph(archive, expected, prefix)
                def public(name):
                    return prefix+name if name.endswith((".css", ".js")) and name != "media-sw.js" else name
                self.assertEqual(archive.namelist(), sorted([*map(public, expected), *legal_files()]))
                for name, data in legal_files().items():
                    self.assertEqual(archive.read(name), data)
                for name in expected:
                    content = archive.read(public(name))
                    self.assertEqual(content.replace(("./"+prefix).encode(), b"./"),
                                     (ROOT / "portable" / name).read_bytes())
                    if name.endswith((".html", ".js", ".css")):
                        for ref in re.findall(rb"""["']\./([a-zA-Z0-9_-]+\.(?:js|css))["']""", content):
                            self.assertIn(ref.decode(), archive.namelist())
                self.assertNotIn("app.js", archive.namelist())
            with ZipFile(second, "a") as archive:
                archive.writestr("unexpected.txt", b"test")
            self.run_script("--verify", second, success=False)


if __name__ == "__main__":
    unittest.main()
