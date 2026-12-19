"""One explicit local playback operation. Only the JSON result leaves stdout."""
import asyncio
import contextlib
import ipaddress
import json
import logging
import math
import re
import sys
import threading
from datetime import timedelta
from urllib.parse import urlsplit
from uuid import UUID
from xml.sax.saxutils import escape

logging.disable(logging.CRITICAL)

PRIVATE = tuple(map(ipaddress.IPv4Network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def require(ok):
    if not ok:
        raise ValueError()


def private(ip):
    address = ipaddress.IPv4Address(ip)
    require(str(address) == ip and any(address in net for net in PRIVATE))
    return ip


def local_url(url, expected=None):
    require(isinstance(url, str) and 0 < len(url) <= 2048)
    require(all("!" <= c <= "~" and c != "\\" for c in url))
    parsed = urlsplit(url)
    require(parsed.scheme == "http" and parsed.username is None and not parsed.fragment)
    ip = private(parsed.hostname)
    require(not expected or ip == expected)
    require(parsed.netloc == ip or parsed.netloc == f"{ip}:{parsed.port}")
    require(parsed.port is None or parsed.port > 0)
    return url


def device(name, ip, protocol, **details):
    name = "".join(c for c in str(name) if c.isprintable()).strip()[:80]
    return dict(name=name or protocol, ip=private(ip), protocol=protocol, **details)


def cast_discovery(seconds):
    from pychromecast.discovery import discover_chromecasts
    found, browser = discover_chromecasts(max_devices=32, timeout=seconds)
    try:
        results = []
        for item in found:
            with contextlib.suppress(ValueError):
                results.append(device(item.friendly_name or "Cast", item.host, "Cast",
                                      uuid=str(item.uuid), port=item.port))
        require(not found or results)
        return results
    finally:
        browser.stop_discovery()


def cast_command(target, action, request, value):
    from pychromecast import CastInfo, Chromecast, HostServiceInfo
    from pychromecast.const import CAST_TYPE_CHROMECAST
    ip, port = target["ip"], target["port"]
    require(0 < port < 65536)
    info = CastInfo({HostServiceInfo(ip, port)}, UUID(target["uuid"]), None,
                    target["name"], ip, port, CAST_TYPE_CHROMECAST, None)
    cast = Chromecast(info, tries=1, timeout=3, retry_wait=0.1)
    try:
        cast.wait(timeout=4)
        media = cast.media_controller
        if action == "start":
            done = threading.Event()
            accepted = []

            def loaded(ok, response):
                accepted.append(ok and response and response.get("type") == "MEDIA_STATUS")
                done.set()

            media.play_media(request["url"], request["mime"], title="GUUU",
                             stream_type="BUFFERED", callback_function=loaded)
            require(done.wait(6) and accepted[0])
        elif action == "volume":
            cast.set_volume(value, timeout=3)
        else:
            media.update_status()
            media.block_until_active(timeout=3)
            require(media.status.media_session_id is not None)
            if action == "seek":
                media.seek(value, timeout=3)
            else:
                getattr(media, action)(timeout=3)
        return True
    finally:
        cast.disconnect(timeout=2)


async def dlna_renderer(target, session):
    from async_upnp_client.client import HttpResponse, UpnpRequester
    from async_upnp_client.client_factory import UpnpFactory
    from async_upnp_client.profiles.dlna import DmrDevice

    class PinnedRequester(UpnpRequester):
        async def async_http_request(self, http_request):
            req = http_request
            require(req.method in ("GET", "POST"))
            url = local_url(req.url, target["ip"])
            headers = {k: v for k, v in req.headers.items()
                       if k.lower() in ("content-type", "soapaction", "user-agent")}
            async with session.request(req.method, url, headers=headers, data=req.body,
                                       allow_redirects=False) as response:
                require(response.status == 200)
                body = bytearray()
                async for chunk in response.content.iter_chunked(32768):
                    require(len(body) + len(chunk) <= 2 << 20)
                    body.extend(chunk)
                return HttpResponse(response.status, response.headers,
                                    body.decode("utf-8-sig").strip())

    factory = UpnpFactory(PinnedRequester())
    root = await factory.async_create_device(local_url(target["location"], target["ip"]))
    require(root.device_type in DmrDevice.DEVICE_TYPES)
    return DmrDevice(root, None)


def http_session():
    import aiohttp
    return aiohttp.ClientSession(trust_env=False, cookie_jar=aiohttp.DummyCookieJar(),
                                 timeout=aiohttp.ClientTimeout(total=3))


async def dlna_discovery(seconds):
    from async_upnp_client.search import async_search
    found = {}
    received = False

    async def seen(headers):
        nonlocal received
        received = True
        with contextlib.suppress(ValueError, KeyError):
            ip = private(headers["_host"])
            location = local_url(headers["location"], ip)
            key = (headers.get("usn") or location, ip)
            if key not in found and len(found) < 24:
                found[key] = (ip, location)

    await async_search(seen, timeout=seconds,
                       search_target="urn:schemas-upnp-org:device:MediaRenderer:1")
    require(not received or found)
    async with http_session() as session:
        async def describe(ip, location):
            target = device("DLNA", ip, "DLNA", location=location)
            renderer = await asyncio.wait_for(dlna_renderer(target, session), 4)
            return device(renderer.device.friendly_name, ip, "DLNA", location=location)

        results = await asyncio.gather(*(describe(ip, url) for ip, url in list(found.values())),
                                       return_exceptions=True)
        valid = [r for r in results if isinstance(r, dict)]
        if results and not valid:
            raise results[0]
        return valid


async def dlna_command(target, action, request, value):
    async with http_session() as session:
        renderer = await dlna_renderer(target, session)
        if action == "start":
            mime = request["mime"]
            kind = {"audio": "audioItem", "video": "videoItem", "image": "imageItem"}[mime.split("/")[0]]
            meta = ('<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" '
                    'xmlns:dc="http://purl.org/dc/elements/1.1/" '
                    'xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">'
                    '<item id="1" parentID="0" restricted="1"><dc:title>GUUU</dc:title>'
                    f'<upnp:class>object.item.{kind}</upnp:class>'
                    f'<res protocolInfo="http-get:*:{mime}:*">{escape(request["url"])}</res>'
                    '</item></DIDL-Lite>')
            await renderer.async_set_transport_uri(request["url"], "GUUU", meta)
            await renderer.async_play()
        elif action == "volume":
            await renderer.async_set_volume_level(value)
        elif action == "seek":
            await renderer.async_seek_rel_time(timedelta(seconds=int(value)))
        else:
            await getattr(renderer, "async_" + action)()
        return True


async def airplay_discovery(seconds):
    import pyatv
    from pyatv.const import Protocol
    found = await pyatv.scan(asyncio.get_running_loop(), timeout=seconds, protocol=Protocol.AirPlay)
    result = []
    for item in found[:32]:
        with contextlib.suppress(ValueError):
            service = item.get_service(Protocol.AirPlay)
            if service:
                result.append(device(item.name, str(item.address), "AirPlay", port=service.port))
    require(not found or result)
    return result


async def airplay_command(target, action, request, value):
    # Legacy HTTP receivers only. Authentication challenges are terminal.
    require(action != "volume")
    base = local_url(f'http://{target["ip"]}:{target["port"]}', target["ip"])
    body = b""
    if action == "start":
        path = "/play"
        body = f'Content-Location: {request["url"]}\r\nStart-Position: 0.000000\r\n'.encode("ascii")
    elif action == "seek":
        path = f"/scrub?position={value:.3f}"
    elif action == "stop":
        path = "/stop"
    else:
        path = "/rate?value=" + ("1.0" if action == "play" else "0.0")
    async with http_session() as session:
        async with session.post(base + path, data=body, allow_redirects=False,
                                headers={"Content-Type": "text/parameters"}) as response:
            return response.status in (200, 204)


async def execute(request):
    action = request["action"]
    if action == "discover":
        seconds = request.get("seconds", 3)
        require(type(seconds) is int and seconds in (2, 3, 5))
        scans = (asyncio.to_thread(cast_discovery, seconds), dlna_discovery(seconds),
                 airplay_discovery(seconds))
        groups = await asyncio.gather(*(asyncio.wait_for(scan, seconds + 5) for scan in scans),
                                      return_exceptions=True)
        states = {}
        devices = []
        for protocol, group in zip(("Cast", "DLNA", "AirPlay"), groups):
            if isinstance(group, list):
                devices.extend(group)
                state = "ok"
            elif isinstance(group, ImportError):
                state = "missing"
            elif isinstance(group, asyncio.TimeoutError):
                state = "timeout"
            elif isinstance(group, OSError):
                state = "network"
            elif isinstance(group, ValueError):
                state = "incompatible"
            else:
                state = "failed"
            states[protocol] = state
        return {"devices": devices, "states": states}

    require(action in ("start", "play", "pause", "stop", "seek", "volume"))
    target = request["device"]
    private(target["ip"])
    value = request.get("value")
    if action == "start":
        local_url(request["url"])
        require(re.fullmatch(r"(audio|video|image)/[a-zA-Z0-9.+-]+", request["mime"]))
    if action in ("volume", "seek"):
        require(type(value) in (float, int) and math.isfinite(value))
        require(0 <= value <= (1 if action == "volume" else 604800))
    if target["protocol"] == "Cast":
        return await asyncio.to_thread(cast_command, target, action, request, value)
    if target["protocol"] == "DLNA":
        return await dlna_command(target, action, request, value)
    if target["protocol"] == "AirPlay":
        return await airplay_command(target, action, request, value)
    return False


async def main():
    request = json.loads(sys.stdin.buffer.read(16385))
    return await asyncio.wait_for(execute(request), timeout=12)


if __name__ == "__main__":
    with contextlib.redirect_stdout(None), contextlib.redirect_stderr(None):
        try:
            result = asyncio.run(main())
        except Exception:
            result = False
    print(json.dumps(result, ensure_ascii=True))
