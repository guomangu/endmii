"""Simulate discovery without opening network interfaces."""
import asyncio
import unittest
from unittest.mock import AsyncMock, patch

import cast


class Discovery(unittest.IsolatedAsyncioTestCase):
    async def test_partial(self):
        item = {"protocol": "AirPlay", "name": "TV"}
        with patch.object(cast, "cast_discovery", side_effect=ImportError("private")), \
             patch.object(cast, "dlna_discovery", AsyncMock(side_effect=asyncio.TimeoutError)), \
             patch.object(cast, "airplay_discovery", AsyncMock(return_value=[item])) as scan:
            result = await cast.execute({"action": "discover", "seconds": 5})
            scan.assert_awaited_once_with(5)
            self.assertEqual(result, {"devices": [item], "states": {
                "Cast": "missing", "DLNA": "timeout", "AirPlay": "ok"}})

    async def test_empty_and_failed(self):
        for error, state in ((OSError(), "network"), (ValueError(), "incompatible"),
                             (ImportError(), "missing"), (RuntimeError(), "failed")):
            with patch.object(cast, "cast_discovery", side_effect=error), \
                 patch.object(cast, "dlna_discovery", AsyncMock(side_effect=error)), \
                 patch.object(cast, "airplay_discovery", AsyncMock(return_value=[])):
                result = await cast.execute({"action": "discover"})
                self.assertEqual(result, {"devices": [], "states": {
                    "Cast": state, "DLNA": state, "AirPlay": "ok"}})

    async def test_limit(self):
        with self.assertRaises(ValueError):
            await cast.execute({"action": "discover", "seconds": 60})


if __name__ == "__main__":
    unittest.main()
