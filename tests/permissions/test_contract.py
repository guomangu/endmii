"""Invariants de la matrice et du modèle boto3, sans client ni transport."""
import unittest

from checks import matrix, ROLES, ZONES
from qualify import Witnesses


class QualificationContract(unittest.TestCase):
    def test_scoped_matrix(self):
        plan = dict(bucket="bucket-qa", ids={zone: str(i+1)*64 for i, zone in enumerate(ZONES)})
        witnesses = Witnesses(plan, None)
        modified = set()
        for role, op, zone, path, expected in matrix():
            self.assertIn(role, ROLES)
            self.assertIn(zone, ZONES)
            if path == "journal/":
                self.assertEqual(op, "list")
            else:
                key = witnesses.key(zone, path)
                self.assertTrue(key.startswith("guuu-portable-v1/" + plan["ids"][zone] + "/"))
            if op in ("create", "replace", "overwrite", "delete"):
                self.assertNotIn((zone, path), modified)
                modified.add((zone, path))
                if role != "owner" and expected != "deny":
                    self.assertIn(role, ("depositor", "contributor"))
                    self.assertEqual(role, zone)
                    self.assertIn((op, expected), (("create", "allow"), ("replace", "conflict")))
                    self.assertIn(path.split("/")[0], ("journal", "thumb", "data"))
            if zone == "outside" and role != "owner":
                self.assertEqual(expected, "deny")
        self.assertEqual(len(modified), 170)

    def test_unrelated_cleanup_paths(self):
        witnesses = Witnesses({"ids": {"space": "a"*64}, "bucket": "bucket-qa"}, None)
        for key in ("", "journal/", "data/foo/0", "account.key/../test",
                    "data/"+"b"*64+"/1", "thumb/"+"c"*64+"/", "restore.claim/"):
            with self.assertRaises(ValueError):
                witnesses.key("space", key)

    def test_sdk_models(self):
        try:
            from botocore.loaders import create_loader
            from botocore.model import ServiceModel
            from botocore.validate import validate_parameters
        except ImportError:
            self.skipTest("Installer boto3 pour vérifier les modèles locaux.")
        service = ServiceModel(create_loader().load_service_model("s3", "service-2"))
        bucket = dict(Bucket="bucket-qa")
        obj = dict(bucket, Key="guuu-portable-v1/"+"a"*64+"/account.key")
        for operation, params in [
            ("GetBucketVersioning", bucket),
            ("ListObjectsV2", dict(bucket, MaxKeys=1)),
            ("ListObjectsV2", dict(bucket, MaxKeys=1000, Prefix=obj["Key"])),
            ("GetObject", obj),
            ("PutObject", dict(obj, Body=bytes(32), IfNoneMatch="*")),
            ("DeleteObject", dict(obj, IfMatch='"'+"b"*32+'"')),
        ]:
            validate_parameters(params, service.operation_model(operation).input_shape)


if __name__ == "__main__":
    unittest.main()
