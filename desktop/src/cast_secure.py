"""One private Cast device per process. Line-delimited JSON over anonymous pipes."""
import contextlib
import ipaddress
import json
import logging
import re
import sys
import threading
import time
from uuid import UUID

NAMESPACE = "urn:x-cast:fr.guuu.media"
LIMIT = 60 * 1024
LAN = tuple(map(ipaddress.IPv4Network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def require(ok):
    if not ok:
        raise ValueError("Invalid Cast request")


def read_line(stream):
    line = stream.readline(LIMIT + 1)
    if not line:
        return None
    require(len(line) <= LIMIT and line.endswith(b"\n"))
    obj = json.loads(line)
    require(isinstance(obj, dict))
    return obj


def connect(config):
    target = config["device"]
    app = config["appId"]
    session = config["id"]
    require(str(UUID(session)) == session)
    require(re.fullmatch("[0-9A-F]{8}", app))
    require(target["protocol"] == "Cast")
    ip, port = target["ip"], target["port"]
    require(type(port) is int and 0 < port < 65536)
    require(isinstance(ip, str) and any(ipaddress.IPv4Address(ip) in net for net in LAN))
    host = (ip, port, UUID(target["uuid"]), None, target["name"])
    from pychromecast import get_chromecast_from_host
    return get_chromecast_from_host(host, tries=1, timeout=3, retry_wait=0.1)


def run(stream, output):
    config = read_line(stream)
    cast = connect(config)
    from pychromecast.controllers import BaseController
    app, session = config["appId"], config["id"]
    connected = threading.Event()
    closed = threading.Event()
    lock = threading.Lock()

    def emit(msg):
        line = json.dumps(msg, separators=(",", ":"), allow_nan=False)
        require(len(line) < LIMIT)
        with lock:
            output.write(line + "\n")
            output.flush()

    class Channel(BaseController):
        def receive_message(self, _message, data):
            if (connected.is_set() and not closed.is_set() and cast.app_id == app
                    and isinstance(data, dict) and data.get("id") == session
                    and data.get("type") in ("pair", "packet", "ended", "error")):
                emit(data)
            return True

        def channel_disconnected(self):
            if connected.is_set() and not closed.is_set():
                closed.set()
                emit({"id": session, "type": "error"})

    try:
        # No automatic launch on send: never follow another receiver application.
        channel = Channel(NAMESPACE)
        cast.register_handler(channel)
        cast.wait(timeout=4)
        cast.start_app(app, force_launch=True)
        end = time.monotonic() + 10
        while cast.app_id != app or not channel.is_active:
            require(time.monotonic() < end)
            time.sleep(0.05)
        emit({"ready": True})
        connected.set()
        while not closed.is_set():
            msg = read_line(stream)
            if msg is None:
                break
            require(msg.get("id") == session and msg.get("type") in ("hello", "packet"))
            require(not closed.is_set() and cast.app_id == app and channel.is_active)
            channel.send_message(msg, no_add_request_id=True)
    finally:
        closed.set()
        with contextlib.suppress(Exception):
            if connected.is_set() and cast.app_id == app:
                cast.quit_app()
        cast.disconnect(timeout=2)


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    output_pipe = sys.stdout
    try:
        with contextlib.redirect_stdout(None), contextlib.redirect_stderr(None):
            run(sys.stdin.buffer, output_pipe)
    except Exception:
        sys.exit(1)
