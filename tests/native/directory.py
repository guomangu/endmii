"""Run native_selection against a disposable synthetic directory under Mutter."""
import http.server
import os
from pathlib import Path
import resource
import secrets
import subprocess
import sys
import tempfile
import threading
import time
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent


def isolated(binary, stress):
    with tempfile.TemporaryDirectory() as home:
        config = Path(home) / "bus.conf"
        config.write_text(f"""<busconfig><type>session</type>
        <listen>unix:tmpdir={escape(home)}</listen><auth>EXTERNAL</auth>
        <policy context="default"><allow send_destination="*"/>
        <allow receive_sender="*"/><allow own="*"/></policy></busconfig>""")
        env = dict(PATH="/usr/bin:/bin", HOME=home, TMPDIR=home, XDG_RUNTIME_DIR=home,
                   LANG="C.UTF-8", LIBGL_ALWAYS_SOFTWARE="1", NO_AT_BRIDGE="1",
                   GDK_BACKEND="x11", GTK_A11Y="none", GSETTINGS_BACKEND="memory",
                   GIO_USE_VFS="local", GTK_USE_PORTAL="0",
                   GUUU_DIRECTORY_TEST="1", GUUU_DIRECTORY_STRESS=str(int(stress)))
        subprocess.run([
            "dbus-run-session", "--config-file", str(config), "--",
            "mutter", "--headless", "--wayland", "--virtual-monitor", "1440x960",
            "--wayland-display", "guuu", "--", sys.executable, "-IB",
            str(Path(__file__).resolve()), "--child", str(binary),
        ], env=env, cwd=home, check=True, timeout=100)


def enter():
    import ctypes as c
    x = c.CDLL("libX11.so.6")
    xt = c.CDLL("libXtst.so.6")
    x.XOpenDisplay.restype = c.c_void_p
    display = c.c_void_p(x.XOpenDisplay(None))
    if not display:
        raise RuntimeError("Missing test display")
    try:
        key = x.XKeysymToKeycode(display, 0xff0d)
        for down in (1, 0):
            if not xt.XTestFakeKeyEvent(display, key, down, c.c_ulong(0)):
                raise RuntimeError("XTest failed")
        x.XSync(display, 0)
    finally:
        x.XCloseDisplay(display)


def run(binary):
    if os.getenv("GUUU_DIRECTORY_TEST") != "1" or Path.cwd() != Path.home():
        raise SystemExit("Private compositor required")
    root = Path("Essai GUUU")
    for folder in ("Musique/Été", "Vidéos", "Vide"):
        (root / folder).mkdir(parents=True)
    (root / "Musique/Été/commun.txt").write_text("premier témoin\n")
    (root / "Vidéos/commun.txt").write_text("second témoin\n")
    (root / "Vidéos/zéro.bin").touch()
    notes = root / "notes.txt"
    notes.write_text("racine\n")
    Path("Invalide").mkdir()
    Path("Invalide/lien").symlink_to("../Essai GUUU/notes.txt")
    stress = os.environ.get("GUUU_DIRECTORY_STRESS") == "1"
    if stress:
        for index in range(4096):
            (root / f"tiny-{index}").write_bytes(index.to_bytes(2, "big"))
        with (root / "sparse.bin").open("xb") as stream:
            stream.write(b"HEAD")
            stream.seek(16 * 1024**3 - 4)
            stream.write(b"TAIL")
    prefix = "/" + secrets.token_hex(24) + ("/stress/" if stress else "/")
    html = (HERE / "directory.html").read_bytes()
    actions = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.path != prefix:
                return self.send_error(404)
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(html)

        def do_POST(self):
            if self.path == prefix + "mutate":
                notes.write_text("modifié après inventaire\n")
            elif self.path == prefix + "enter":
                time.sleep(.25)
                enter()
            else:
                return self.send_error(404)
            actions.append(self.path[len(prefix):])
            self.send_response(204)
            self.end_headers()

    with http.server.HTTPServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}{prefix}"
        try:
            subprocess.run([binary, "native_selection", "--ignored", "--nocapture",
                            "--test-threads=1"], env=dict(os.environ, GUUU_TEST_DIRECTORY_URL=url),
                           check=True, timeout=70)
        finally:
            server.shutdown()
    if actions != ["enter", "mutate"] + ["enter"] * 4:
        raise SystemExit("Incomplete selection sequence")
    max_rss = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
    print(f"DIRECTORY_OK stress={stress} max_child_rss_kib={max_rss}")


if __name__ == "__main__":
    if len(sys.argv) == 2 or (len(sys.argv) == 3 and sys.argv[2] == "--stress"):
        isolated(Path(sys.argv[1]).resolve(strict=True), len(sys.argv) == 3)
    elif len(sys.argv) == 3 and sys.argv[1] == "--child":
        run(sys.argv[2])
    else:
        raise SystemExit("Usage: python3 tests/native/directory.py TEST_BINARY [--stress]")
