"""Contrôle du paquet statique sans navigateur ni service distant."""
from pathlib import Path
import subprocess
import hashlib
import sys
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "packaging/static-zip.py"


class StaticZipTest(unittest.TestCase):
    def run_script(self, *args, success=True):
        result = subprocess.run([sys.executable, SCRIPT, *args], cwd=ROOT, capture_output=True)
        self.assertEqual(result.returncode == 0, success, result.stderr.decode())
        return result.stdout.decode()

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
                self.assertEqual(archive.namelist(), expected)
                extracted = Path(folder) / "extracted"
                archive.extractall(extracted)
                self.assertEqual(sorted(p.name for p in extracted.iterdir()), expected)
                for name in expected:
                    self.assertEqual((extracted / name).read_bytes(), (ROOT / "portable" / name).read_bytes())
                    self.assertEqual(archive.read(name), (ROOT / "portable" / name).read_bytes())
            with ZipFile(second, "a") as archive:
                archive.writestr("unexpected.txt", b"test")
            self.run_script("--verify", second, success=False)


if __name__ == "__main__":
    unittest.main()
