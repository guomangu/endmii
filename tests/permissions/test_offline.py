"""Contrôle hors ligne des plans IAM jetables, sans client ni identifiant."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
ENDPOINT = "https://s3.example.invalid"
BUCKET = "guuu-test-a"


class OfflinePlan(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir="/dev/shm")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.plan = self.root / "plan-neuf"

    def invoke(self, args, success):
        self.assertNotIn("--live", args)
        result = subprocess.run(
            args, cwd=self.root, stdin=subprocess.DEVNULL, capture_output=True,
            text=True, timeout=30, env={"PATH": os.environ["PATH"], "HOME": str(self.root),
                                       "PYTHONDONTWRITEBYTECODE": "1"},
        )
        output = result.stdout + result.stderr
        self.assertTrue(output.strip(), "Bannière manquante")
        for marker in (str(self.root), BUCKET, "example.invalid", "Traceback",
                       "arn:aws:", "canari-confidentiel", "node:internal"):
            self.assertFalse(marker in output, "Détail privé ou trace dans la sortie")
        if args[0] == sys.executable:
            self.assertEqual(result.returncode, 0 if success else 2)
            self.assertFalse(result.stderr)
            expected = {"status": "offline", "checks": 314} if success else {"status": "refused"}
            self.assertEqual(json.loads(result.stdout), expected)
        else:
            self.assertEqual(result.returncode == 0, success)
        if not success:
            self.assertNotRegex(output, r"[a-fA-F0-9]{64}")
        return output

    def generate(self, endpoint=ENDPOINT, success=True):
        return self.invoke(["node", HERE / "plan.mjs", "--bucket", BUCKET,
                            "--endpoint", endpoint, "--region", "eu-west-1",
                            "--out", self.plan], success)

    def prepare(self):
        output = self.generate()
        expected = hashlib.sha256((self.plan / "plan.json").read_bytes()).hexdigest()
        self.assertEqual(output, expected + "\n")
        return expected

    def qualify(self, digest, *extra, success=False):
        return self.invoke([sys.executable, "-B", HERE / "qualify.py", "--plan", self.plan,
                            "--sha256", digest, *extra], success)

    def test_valid(self):
        digest = self.prepare()
        self.assertEqual(self.plan.stat().st_mode & 0o777, 0o700)
        self.assertEqual({p.name for p in self.plan.iterdir()},
                         {"plan.json", "reader.json", "depositor.json", "contributor.json"})
        snapshot = {}
        for path in self.plan.iterdir():
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            snapshot[path] = path.read_bytes()
        banner = self.qualify(digest, success=True)
        for value in json.loads(snapshot[self.plan / "plan.json"])["ids"].values():
            self.assertFalse(value in banner)
        self.generate(success=False)
        self.assertEqual(snapshot, {p: p.read_bytes() for p in self.plan.iterdir()})

    def test_policy_tampering(self):
        digest = self.prepare()
        for role in ("reader", "depositor", "contributor"):
            with self.subTest(role=role):
                path = self.plan / (role + ".json")
                original = path.read_bytes()
                path.write_bytes(b'{"Statement":"canari-confidentiel"}')
                self.qualify(digest)
                path.write_bytes(original)

    def test_plan_tampering(self):
        digest = self.prepare()
        path = self.plan / "plan.json"
        path.write_bytes(path.read_bytes().replace(b"eu-west-1", b"eu-west-2"))
        self.qualify(digest)
        path.write_bytes(path.read_bytes() + b"\n")
        self.qualify(hashlib.sha256(path.read_bytes()).hexdigest())

    def test_symlink(self):
        digest = self.prepare()
        path = self.plan / "reader.json"
        target = self.root / "outside.json"
        path.rename(target)
        path.symlink_to(target)
        self.qualify(digest)

    def test_bad_endpoint(self):
        for endpoint in ("http://s3.example.invalid", ENDPOINT + "/canari-confidentiel",
                         "https://canari-confidentiel@s3.example.invalid"):
            with self.subTest(endpoint=endpoint):
                self.generate(endpoint, success=False)
                self.assertFalse(self.plan.exists())

    def test_confirmation_alone(self):
        digest = self.prepare()
        self.qualify(digest, "--confirm-bucket", BUCKET)


if __name__ == "__main__":
    unittest.main()
