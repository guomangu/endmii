"""Isolated native portable window. Called only after qualify.py checks the profile."""
import http.client
import os
from pathlib import Path
import subprocess


def listeners(pid):
    # Match socket inodes to this GTK process only. Never probe other applications.
    process = Path("/proc") / pid
    sockets = set()
    for fd in (process / "fd").iterdir():
        try:
            sockets.add(os.readlink(fd))
        except FileNotFoundError:
            continue
    ports = set()
    for row in (process / "net/tcp").read_text().splitlines()[1:]:
        fields = row.split()
        host, port = fields[1].split(":")
        if host == "0100007F" and fields[3] == "0A" and f"socket:[{fields[9]}]" in sockets:
            ports.add(int(port, 16))
    return ports


def check_server(port):
    for route, status in [("/portable/", 200), ("/portable/app.js", 200),
                          ("/api/list", 404), ("/", 404)]:
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            connection.request("GET", route)
            response = connection.getresponse()
            body = response.read()
            if response.status != status:
                raise RuntimeError("Réponse locale inattendue")
            if route == "/portable/" and (b'id="login"' not in body or b'id="connect"' not in body):
                raise RuntimeError("Formulaire absent")
        finally:
            connection.close()


def check(js, click, request, wait, tool):
    env = os.environ.copy()
    if env.get("GUUU_TEST_XDO_LIBDIR"):
        env["LD_LIBRARY_PATH"] = env["GUUU_TEST_XDO_LIBDIR"]

    def xdo(*args, required=True):
        return subprocess.run([tool, *args], capture_output=True, timeout=10, env=env,
                              check=required, text=True).stdout.strip()

    def windows(pattern):
        return xdo("search", "--onlyvisible", "--name", pattern, required=False).splitlines()

    def drive():
        return windows("^GUUU · Mon Drive$")

    def launch():
        click(".welcome button.primary")
        wait(lambda: js("return !document.querySelector('.welcome button.primary')?.disabled"))

    wait(lambda: js("return !!document.querySelector('.welcome button.primary')"))
    primary, = wait(lambda: windows("^GUUU$"))
    pid = xdo("getwindowpid", primary)
    if not pid.isdigit() or drive():
        raise RuntimeError("Profil inattendu")
    baseline = listeners(pid)
    main_handle = request("/window")
    for run in (1, 2):
        launch()
        window, = wait(drive)
        if window == primary or xdo("getwindowpid", window) != pid:
            raise RuntimeError("Fenêtre externe")
        port, = wait(lambda: listeners(pid) - baseline)
        check_server(port)
        # WebKitGTK usually hides the private WebContext from Tauri WebDriver.
        extra = set(request("/window/handles")) - {main_handle}
        if extra:
            handle, = extra
            request("/window", {"handle": handle})
            try:
                wait(lambda: js("return !!document.querySelector('#connect:enabled')"))
                if not js("""
                    return location.pathname === '/portable/' && isSecureContext &&
                      !window.__TAURI_INTERNALS__ && !window.__TAURI__ && !window.ipc &&
                      !window.webkit?.messageHandlers?.ipc;
                """):
                    raise RuntimeError("Contexte privilégié")
            finally:
                request("/window", {"handle": main_handle})
        launch()
        if drive() != [window] or listeners(pid) - baseline != {port}:
            raise RuntimeError("Doublon")
        xdo("windowfocus", "--sync", window)
        xdo("key", "--clearmodifiers", "ctrl+w")
        wait(lambda: not drive() and port not in listeners(pid))
        wait(lambda: js("return !!document.querySelector('.welcome .local-access')"))
        ipc = "IPC absent" if extra else "IPC non observable via WebDriver"
        print(f"Session {run} · fenêtre dédiée unique, serveur privé fermé, {ipc}", flush=True)
