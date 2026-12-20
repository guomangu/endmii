"""Simulate discovery without opening network interfaces."""
import asyncio
import unittest
from unittest.mock import AsyncMock, patch, Mock
from types import SimpleNamespace

import cast


class Fedora(unittest.TestCase):
    def test_pychromecast13(self):
        media = Mock()
        media.status.media_session_id = 1
        def start(url, mime, **args):
            args["callback_function"]({"type": "MEDIA_STATUS"})
        media.play_media.side_effect = start
        client = Mock(media_controller=media)
        lib = SimpleNamespace(get_chromecast_from_host=Mock(return_value=client))
        target = dict(ip="192.168.10.3", port=8009, uuid="b"*32, name="Salon")
        with patch.dict("sys.modules", {"pychromecast":lib, "pychromecast.const":
                                      SimpleNamespace(CAST_TYPE_CHROMECAST="cast")}):
            self.assertTrue(cast.cast_command(target,"start",dict(url="http://192.168.10.4/v",mime="video/mp4"),0))
            self.assertTrue(cast.cast_command(target,"seek",{},3720))
            media.seek.assert_called_once_with(3720)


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
