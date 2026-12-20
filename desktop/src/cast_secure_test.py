"""Offline checks for the dedicated Fedora receiver channel."""
import io
import json
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import cast_secure as bridge

SESSION = '01234567-89ab-cdef-0123-456789abcdef'
DEVICE = dict(protocol='Cast', ip='192.168.0.2', port=8009, uuid=SESSION, name='TV')
CONFIG = dict(device=DEVICE, id=SESSION, appId='ABCDEF01')


class SecureCast(unittest.TestCase):
    def test_refuse_non_lan(self):
        for ip in ('127.0.0.1', '203.0.113.1', '169.254.1.1', 'localhost'):
            with self.assertRaises(ValueError):
                bridge.connect(dict(CONFIG, device=dict(DEVICE, ip=ip)))

    def test_bad_frame(self):
        for data in (b'{}', b'[]\n', b' ' * bridge.LIMIT + b'{}\n'):
            with self.assertRaises(ValueError):
                bridge.read_line(io.BytesIO(data))

    def test_private_messages(self):
        sent = []
        tv = Mock(app_id=CONFIG['appId'])

        class Controller:
            is_active = True

            def __init__(self, namespace):
                self.namespace = namespace

            def send_message(self, message, **kwargs):
                sent.append(message)
                self.receive_message(None, dict(message, type='pair', id='other'))
                if message['type'] == 'hello':
                    self.receive_message(None, dict(message, type='pair'))
                else:
                    self.receive_message(None, message)
                    self.receive_message(None, dict(id=SESSION, type='ended'))
                    self.channel_disconnected()

        hello = dict(id=SESSION, type='hello')
        packet = dict(id=SESSION, type='packet', n=1, data='YWJj')
        stream = io.BytesIO(b''.join(json.dumps(obj).encode() + b'\n' for obj in
                                     [CONFIG, hello, packet]))
        output = io.StringIO()
        module = SimpleNamespace(BaseController=Controller)
        with patch.object(bridge, 'connect', return_value=tv), patch.dict(
                sys.modules, {'pychromecast.controllers': module}):
            bridge.run(stream, output)
        self.assertEqual(sent, [hello, packet])
        self.assertEqual(list(map(json.loads, output.getvalue().splitlines())), [
            {'ready': True}, dict(hello, type='pair'), packet,
            dict(id=SESSION, type='ended'), dict(id=SESSION, type='error')])
        tv.disconnect.assert_called_once()


if __name__ == '__main__':
    unittest.main()
