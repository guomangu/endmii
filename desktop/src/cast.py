"""One explicit local playback operation. Only the JSON result leaves stdout."""
import asyncio
import contextlib
import fcntl
import ipaddress
import json
import logging
import math
import os
import re
import select
import shlex
import socket
import struct
import subprocess
import sys
import threading
import time
import urllib.request
import xml.etree.ElementTree as ET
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


def _list_lan_ipv4s():
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            # SIOCGIFCONF = 0x8912 on Linux
            max_bytes = 4096
            names = bytearray(max_bytes)
            outbytes = struct.unpack("iL", fcntl.ioctl(
                s.fileno(), 0x8912, struct.pack("iL", max_bytes,
                (ctypes_buf := (names)) and 0)
            ))[0] if False else 0
            _ = outbytes
        finally:
            s.close()
    except Exception:
        pass
    # Pure stdlib via /proc/net/fib_trie or socket.if_nameindex + SIOCGIFADDR (0x8915)
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            for _, ifname in socket.if_nameindex():
                if ifname == "lo" or ifname.startswith(("tun", "tap", "wg", "tailscale", "docker", "br-", "virbr", "veth")):
                    continue
                try:
                    req = struct.pack("256s", ifname.encode("utf-8")[:15])
                    res = fcntl.ioctl(s.fileno(), 0x8915, req)
                    ip = socket.inet_ntoa(res[20:24])
                    with contextlib.suppress(ValueError):
                        ips.append(private(ip))
                except OSError:
                    continue
        finally:
            s.close()
    except Exception:
        pass
    return list(dict.fromkeys(ips))


def _unescape_avahi(text):
    return re.sub(r"\\(\d{3})", lambda m: chr(int(m.group(1))), text)


def avahi_discover(service_types, seconds, protocol_label):
    if not os.path.isfile("/usr/bin/avahi-browse"):
        return None
    results = []
    seen = set()
    for st in service_types:
        st_arg = st.rstrip(".")
        if st_arg.endswith(".local"):
            st_arg = st_arg[:-6]
        try:
            proc = subprocess.run(
                ["/usr/bin/avahi-browse", "-ptr", st_arg],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=max(2, int(seconds)),
                check=False,
            )
            output = proc.stdout.decode("utf-8", errors="replace")
        except subprocess.TimeoutExpired as exc:
            output = (exc.stdout or b"").decode("utf-8", errors="replace")
        except OSError:
            return None
        for line in output.splitlines():
            if not line.startswith("=;"):
                continue
            parts = line.split(";")
            if len(parts) < 9 or parts[2] != "IPv4":
                continue
            raw_name = _unescape_avahi(parts[3])
            ip_str = parts[7].strip()
            try:
                ip = private(ip_str)
                port = int(parts[8])
                require(0 < port < 65536)
            except (ValueError, TypeError):
                continue
            txt_raw = ";".join(parts[9:])
            txt = {}
            with contextlib.suppress(ValueError):
                for tok in shlex.split(txt_raw):
                    if "=" in tok:
                        k, v = tok.split("=", 1)
                        txt[k.lower()] = v
            if "@" in raw_name and st_arg.startswith("_raop"):
                raw_name = raw_name.split("@", 1)[1]
            friendly = txt.get("fn") or raw_name or protocol_label
            dedup_key = (txt.get("id") or txt.get("deviceid") or raw_name, ip, port)
            if dedup_key in seen:
                continue
            seen.add(dedup_key)
            if protocol_label == "Cast":
                results.append(device(friendly, ip, "Cast", uuid=txt.get("id", ""), port=port))
            else:
                results.append(device(friendly, ip, "AirPlay", port=port))
    return results


def _dns_encode_name(name):
    out = bytearray()
    for part in name.strip(".").split("."):
        b = part.encode("utf-8")
        out.append(len(b))
        out.extend(b)
    out.append(0)
    return bytes(out)


def _dns_read_name(buf, offset, depth=0):
    if depth > 16 or offset >= len(buf):
        raise ValueError()
    labels = []
    pos = offset
    jumped = False
    while pos < len(buf):
        length = buf[pos]
        if length == 0:
            pos += 1
            break
        if (length & 0xC0) == 0xC0:
            if pos + 1 >= len(buf):
                raise ValueError()
            ptr = ((length & 0x3F) << 8) | buf[pos + 1]
            sub, _ = _dns_read_name(buf, ptr, depth + 1)
            labels.extend(sub)
            pos += 2
            jumped = True
            break
        pos += 1
        if pos + length > len(buf):
            raise ValueError()
        labels.append(buf[pos:pos + length].decode("utf-8", errors="replace"))
        pos += length
    return labels, (pos if not jumped else offset + 2 if (buf[offset] & 0xC0) == 0xC0 else pos)


def _dns_skip_name(buf, offset):
    pos = offset
    while pos < len(buf):
        length = buf[pos]
        if length == 0:
            return pos + 1
        if (length & 0xC0) == 0xC0:
            return pos + 2
        pos += 1 + length
    raise ValueError()


def _mdns_query_packet(service_types):
    header = struct.pack("!HHHHHH", 0, 0, len(service_types), 0, 0, 0)
    body = bytearray()
    for st in service_types:
        # QTYPE=PTR (12), QCLASS=IN with QU bit (0x8001) so responders reply directly to our port
        body.extend(_dns_encode_name(st))
        body.extend(struct.pack("!HH", 12, 0x8001))
    return header + bytes(body)


def mdns_discover(service_types, seconds, protocol_label):
    ptrs = {}   # instance_name -> service_type
    srvs = {}   # instance_name -> (port, target_host)
    txts = {}   # instance_name -> dict
    addrs = {}  # host_lower -> ipv4
    src_by_inst = {}

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 255)
        sock.setblocking(False)
        sock.bind(("", 0))
        pkt = _mdns_query_packet(service_types)
        sock.sendto(pkt, ("224.0.0.251", 5353))
        deadline = time.monotonic() + max(1.0, float(seconds))
        sent_second = False
        while True:
            rem = deadline - time.monotonic()
            if rem <= 0:
                break
            if not sent_second and rem < max(0.5, float(seconds) / 2):
                with contextlib.suppress(OSError):
                    sock.sendto(pkt, ("224.0.0.251", 5353))
                sent_second = True
            ready, _, _ = select.select([sock], [], [], min(rem, 0.2))
            if not ready:
                continue
            try:
                data, addr = sock.recvfrom(8192)
            except OSError:
                continue
            if len(data) < 12:
                continue
            src_ip = addr[0]
            try:
                _, _, qdcount, ancount, nscount, arcount = struct.unpack("!HHHHHH", data[:12])
                pos = 12
                for _ in range(qdcount):
                    pos = _dns_skip_name(data, pos) + 4
                for _ in range(ancount + nscount + arcount):
                    if pos >= len(data):
                        break
                    name_labels, _ = _dns_read_name(data, pos)
                    pos = _dns_skip_name(data, pos)
                    if pos + 10 > len(data):
                        break
                    rtype, _, _, rdlen = struct.unpack("!HHIH", data[pos:pos + 10])
                    pos += 10
                    rdata_start = pos
                    pos += rdlen
                    if pos > len(data):
                        break
                    fqdn = ".".join(name_labels)
                    fqdn_l = fqdn.lower()
                    if rtype == 12:  # PTR
                        target_labels, _ = _dns_read_name(data, rdata_start)
                        inst = ".".join(target_labels)
                        for st in service_types:
                            if fqdn_l == st.strip(".").lower():
                                ptrs[inst] = st
                                src_by_inst[inst] = src_ip
                    elif rtype == 33 and rdlen >= 6:  # SRV
                        _, _, port = struct.unpack("!HHH", data[rdata_start:rdata_start + 6])
                        tlabels, _ = _dns_read_name(data, rdata_start + 6)
                        srvs[fqdn] = (port, ".".join(tlabels).lower())
                        src_by_inst.setdefault(fqdn, src_ip)
                    elif rtype == 16:  # TXT
                        kv = {}
                        tpos = rdata_start
                        while tpos < rdata_start + rdlen:
                            tlen = data[tpos]
                            tpos += 1
                            if tpos + tlen > rdata_start + rdlen:
                                break
                            item = data[tpos:tpos + tlen].decode("utf-8", errors="replace")
                            tpos += tlen
                            if "=" in item:
                                k, v = item.split("=", 1)
                                kv[k.lower()] = v
                        txts[fqdn] = kv
                    elif rtype == 1 and rdlen == 4:  # A
                        ip_str = socket.inet_ntoa(data[rdata_start:rdata_start + 4])
                        addrs[fqdn_l] = ip_str
            except ValueError:
                continue
    finally:
        sock.close()

    results = []
    seen = set()
    for inst, stype in list(ptrs.items())[:32]:
        port, host = srvs.get(inst, (8009 if protocol_label == "Cast" else 7000, ""))
        ip = addrs.get(host) or src_by_inst.get(inst)
        if not ip:
            continue
        txt = txts.get(inst, {})
        raw_label = inst.split(".", 1)[0]
        if "@" in raw_label and stype.startswith("_raop"):
            raw_label = raw_label.split("@", 1)[1]
        friendly = txt.get("fn") or raw_label or protocol_label
        dedup_key = (txt.get("id") or txt.get("deviceid") or inst, ip, port)
        if dedup_key in seen:
            continue
        seen.add(dedup_key)
        with contextlib.suppress(ValueError):
            if protocol_label == "Cast":
                results.append(device(friendly, ip, "Cast", uuid=txt.get("id", ""), port=port))
            else:
                results.append(device(friendly, ip, "AirPlay", port=port))
    return results


def dlna_discovery_stdlib(seconds):
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            raise ValueError("Redirect blocked")

    opener = urllib.request.build_opener(NoRedirect())
    found = {}
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
        sock.setblocking(False)
        msg = (
            "M-SEARCH * HTTP/1.1\r\n"
            "HOST: 239.255.255.250:1900\r\n"
            'MAN: "ssdp:discover"\r\n'
            f"MX: {min(3, max(1, int(seconds)))}\r\n"
            "ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n"
        ).encode("ascii")
        lan_ips = _list_lan_ipv4s()
        if lan_ips:
            for lip in lan_ips:
                with contextlib.suppress(OSError):
                    sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(lip))
                    sock.sendto(msg, ("239.255.255.250", 1900))
        else:
            sock.sendto(msg, ("239.255.255.250", 1900))
        deadline = time.monotonic() + max(1.0, float(seconds))
        while True:
            rem = deadline - time.monotonic()
            if rem <= 0:
                break
            ready, _, _ = select.select([sock], [], [], min(rem, 0.2))
            if not ready:
                continue
            try:
                data, addr = sock.recvfrom(4096)
            except OSError:
                continue
            headers = {}
            for line in data.decode("iso-8859-1", errors="ignore").splitlines()[1:]:
                if ":" in line:
                    k, v = line.split(":", 1)
                    headers[k.strip().lower()] = v.strip()
            with contextlib.suppress(ValueError, KeyError):
                ip = private(addr[0])
                location = local_url(headers["location"], ip)
                key = (headers.get("usn") or location, ip)
                if key not in found and len(found) < 24:
                    found[key] = (ip, location)
    finally:
        sock.close()

    results = []
    for ip, location in found.values():
        with contextlib.suppress(Exception):
            req = urllib.request.Request(location, headers={"User-Agent": "GUUU/1.0"})
            with opener.open(req, timeout=3) as resp:
                require(resp.status == 200)
                raw = resp.read(2 << 20)
            text = raw.decode("utf-8-sig", errors="replace").strip()
            require("<!DOCTYPE" not in text.upper() and "<!ENTITY" not in text.upper())
            root = ET.fromstring(text)
            dtype = next((el.text or "" for el in root.iter() if el.tag.endswith("deviceType")), "")
            require("MediaRenderer" in dtype)
            fname = next((el.text or "" for el in root.iter() if el.tag.endswith("friendlyName")), "DLNA")
            results.append(device(fname, ip, "DLNA", location=location))
    return results


def cast_discovery(seconds):
    try:
        from pychromecast.discovery import discover_chromecasts
    except ImportError:
        res = avahi_discover(["_googlecast._tcp.local."], seconds, "Cast")
        if res is not None:
            return res
        return mdns_discover(["_googlecast._tcp.local."], seconds, "Cast")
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
    import pychromecast as library
    from pychromecast.const import CAST_TYPE_CHROMECAST
    ip, port = target["ip"], target["port"]
    require(0 < port < 65536)
    legacy = not hasattr(library, "HostServiceInfo")
    if legacy:
        # Fedora 44 ships PyChromecast 13.1 with single-argument callbacks.
        host = (ip, port, UUID(target["uuid"]), None, target["name"])
        cast = library.get_chromecast_from_host(host, tries=1, timeout=3, retry_wait=0.1)
    else:
        info = library.CastInfo({library.HostServiceInfo(ip, port)}, UUID(target["uuid"]), None,
                                target["name"], ip, port, CAST_TYPE_CHROMECAST, None)
        cast = library.Chromecast(info, tries=1, timeout=3, retry_wait=0.1)
    timeout = {} if legacy else {"timeout": 3}
    try:
        cast.wait(timeout=4)
        media = cast.media_controller
        if action == "start":
            done = threading.Event()
            accepted = []

            def loaded(ok, response=None):
                if legacy:
                    response, ok = ok, True
                accepted.append(ok and response and response.get("type") == "MEDIA_STATUS")
                done.set()

            media.play_media(request["url"], request["mime"], title="GUUU",
                             stream_type="BUFFERED", callback_function=loaded)
            require(done.wait(6) and accepted[0])
        elif action == "volume":
            cast.set_volume(value, **timeout)
        else:
            media.update_status()
            media.block_until_active(timeout=3)
            require(media.status.media_session_id is not None)
            if action == "position":
                return media.status.current_time if media.status.player_state == "PLAYING" else None
            if action == "seek":
                media.seek(value, **timeout)
            else:
                getattr(media, action)(**timeout)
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
    try:
        from async_upnp_client.search import async_search
    except ImportError:
        return await asyncio.to_thread(dlna_discovery_stdlib, seconds)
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
        if action == "position":
            await renderer.async_update()
            return renderer.media_position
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
    try:
        import pyatv
        from pyatv.const import Protocol
    except ImportError:
        def _fallback():
            res = avahi_discover(["_airplay._tcp.local.", "_raop._tcp.local."], seconds, "AirPlay")
            if res is not None:
                return res
            return mdns_discover(["_airplay._tcp.local.", "_raop._tcp.local."], seconds, "AirPlay")
        return await asyncio.to_thread(_fallback)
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
    if action == "position":
        async with http_session() as session:
            async with session.get(base + "/scrub", allow_redirects=False) as response:
                require(response.status == 200)
                match = re.search(rb"position:\s*([0-9.]+)", await response.content.read(1024))
                return float(match[1]) if match else None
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
        scans = [asyncio.to_thread(cast_discovery, seconds)]
        if not request.get("secureOnly"):
            scans.extend((dlna_discovery(seconds), airplay_discovery(seconds)))
        groups = await asyncio.gather(*(asyncio.wait_for(scan, seconds + 5) for scan in scans),
                                      return_exceptions=True)
        states = {"DLNA":"unavailable", "AirPlay":"unavailable"}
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

    require(action in ("start", "play", "pause", "stop", "seek", "volume", "position"))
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
