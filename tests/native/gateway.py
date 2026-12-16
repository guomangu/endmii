"""Contrôle du véritable relais sur boucle locale, sans contacter le domaine public."""
import http.client
import json
from pathlib import Path
import re
import select
import subprocess
import sys


def require(condition):
    if not condition:
        raise AssertionError()


def check(js, click, wait, source):
    def start(kind, pattern):
        wait(lambda: js(f"return document.querySelector('#{kind}-start')?.disabled"))
        click(f"#{kind}-consent")
        click(f"#{kind}-start")
        link = wait(lambda: js(f"return document.querySelector('#{kind}-url')?.value || ''"))
        match = re.fullmatch(pattern, link)
        require(match)
        return match.groups()

    def stop(kind):
        click(f"#{kind}-stop")
        wait(lambda: js("return !!document.querySelector('#web-start:disabled') && !!document.querySelector('#remote-consent:enabled')"))

    def request(method, path, status, token=None, data=None, **changes):
        headers = {"Host": "guuu.fr", "Origin": "https://guuu.fr", "X-Forwarded-Proto": "https"}
        if token:
            headers["Authorization"] = "Bearer " + token
        if data is not None:
            headers["Content-Type"] = "application/json"
        headers.update(changes)
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
        try:
            connection.request(method, path, None if data is None else json.dumps(data), headers)
            response = connection.getresponse()
            require(response.status == status)
            return response.headers, response.read()
        finally:
            connection.close()

    script = Path(__file__).resolve().parents[2] / "gateway" / "guuu.py"
    process = subprocess.Popen(
        [sys.executable, "-I", str(script), "--port", "0"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    )
    try:
        require(select.select([process.stdout], [], [], 10)[0])
        port = int(process.stdout.readline())
        require(0 < port <= 65535)
        local, = start("web", r"http://127\.0\.0\.1:[1-9]\d{0,4}/#([0-9a-f]{64})")
        request("POST", "/api/list", 503, local, {})
        stop("web")
        remote, = start("remote", r"https://guuu\.fr/#([0-9a-f]{64})")
        require(remote != local)
        for key, value in [("Host", "invalid.test"), ("Origin", "https://invalid.test"),
                           ("X-Forwarded-Proto", "http")]:
            request("POST", "/api/list", 403, remote, {}, **{key: value})
        request("POST", "/api/list", 403, data={})
        request("POST", "/api/list", 403, local, {})
        _, listing = request("POST", "/api/list", 200, remote, {})
        film, = [e for e in json.loads(listing) if e["name"] == "film.webm"]
        require(not film["copied"] and not film["folder"])
        _, payload = request("POST", "/api/open_video", 200, remote,
                             {"id": film["id"], "remote": False})
        path = json.loads(payload)
        require(re.fullmatch(r"/media/[a-f0-9]{64}", path))
        clear = (source / "Album" / "Extraits" / "film.webm").read_bytes()
        total = len(clear)
        require(total == film["size"] and total > 128)
        headers, body = request("HEAD", path, 200, Range="bytes=0-63")
        require(not body and headers["Content-Length"] == str(total))
        require(headers["Accept-Ranges"] == "bytes")
        require(request("GET", path, 200)[1] == clear)
        for spec, first, last in [("7-126", 7, 126), ("97-", 97, total-1), ("-64", total-64, total-1)]:
            headers, body = request("GET", path, 206, Range="bytes=" + spec)
            require(headers["Content-Range"] == f"bytes {first}-{last}/{total}")
            require(body == clear[first:last+1])
        headers, body = request("GET", path, 416, Range=f"bytes={total}-")
        require(not body and headers["Content-Range"] == f"bytes */{total}")
        stop("remote")
        request("POST", "/api/list", 503, remote, {})
        request("GET", path, 503)
        print("Relais local · refus, catalogue, vidéo, plages et révocation validés", flush=True)
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        process.stdout.close()
