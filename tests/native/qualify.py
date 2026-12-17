"""Contrôle du bureau dans un profil et un affichage jetables fournis par le lanceur."""
import contextlib
import http.client
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import time
import traceback

sys.dont_write_bytecode = True
import corpus
import readers

phase = "isolation"


def wait(test, timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = test()
        if value:
            return value
        time.sleep(0.1)
    raise TimeoutError()


def ports():
    with socket.socket() as a, socket.socket() as b:
        for sock in (a, b):
            sock.bind(("127.0.0.1", 0))
        return a.getsockname()[1], b.getsockname()[1]


@contextlib.contextmanager
def desktop(driver, native, binary, drive=False):
    global phase
    phase = "WebDriver"
    port, backend = ports()

    def request(path, data=None, method=None):
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=45)
        try:
            connection.request(method or ("GET" if data is None else "POST"), path,
                               None if data is None else json.dumps(data),
                               {"Content-Type": "application/json"})
            response = connection.getresponse()
            if response.status != 200:
                raise RuntimeError()
            return json.loads(response.read())["value"]
        finally:
            connection.close()

    def ready():
        if process.poll() is not None:
            raise RuntimeError()
        try:
            return request("/status")["ready"]
        except (OSError, http.client.HTTPException):
            return False

    def js(script):
        return request(session + "/execute/sync", {"script": script, "args": []})

    def click(css):
        return wait(lambda: js(f"""
            const el = document.querySelector({json.dumps(css)});
            if (!el || el.disabled || !el.getClientRects().length) return false;
            el.click(); return true;
        """))

    process = subprocess.Popen(
        [driver, "--port", str(port), "--native-port", str(backend), "--native-driver", native],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True,
    )
    session = None
    try:
        wait(ready)
        phase = "ouverture du bureau"
        options = {"tauri:options": {"application": binary}}
        session = "/session/" + request("/session", {"capabilities": {"alwaysMatch": options}})["sessionId"]
        if drive:
            phase = "fenêtre Mon Drive"
            yield js, click, lambda route, data=None: request(session + route, data)
            return
        phase = "déverrouillage local"
        click(".welcome .local-access button.outline")
        wait(lambda: js("return document.querySelector('#import-mode')?.textContent === 'Import local uniquement'"))
        wait(lambda: js("return !!document.querySelector('.import-bar button.primary:enabled')"))
        yield js, click
    finally:
        if session:
            with contextlib.suppress(Exception):
                request(session, method="DELETE")
        with contextlib.suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGTERM)
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()


def import_mixed(js, tool, source):
    global phase
    phase = "sélecteur GTK"
    wait(lambda: js("""
        const button = document.querySelector('.import-bar button.primary');
        if (!button || button.disabled) return false;
        setTimeout(() => button.click(), 50); return true;
    """))

    env = os.environ.copy()
    if env.get("GUUU_TEST_XDO_LIBDIR"):
        env["LD_LIBRARY_PATH"] = env["GUUU_TEST_XDO_LIBDIR"]

    def xdo(*args, check=True):
        return subprocess.run([tool, *args], capture_output=True, timeout=10, env=env,
                              check=check, text=True).stdout.strip()

    window = wait(lambda: xdo("search", "--onlyvisible", "--name", "^Importer dans GUUU$", check=False))
    if not window.isdigit():
        raise RuntimeError()
    xdo("windowfocus", "--sync", window)
    xdo("key", "--clearmodifiers", "ctrl+l")
    time.sleep(0.2)
    xdo("type", "--clearmodifiers", "--delay", "12", str(source))
    xdo("key", "Return")
    time.sleep(0.5)
    xdo("key", "--clearmodifiers", "ctrl+a")
    time.sleep(0.2)
    xdo("key", "Return")
    phase = "bilan de l’import"
    wait(lambda: not xdo("search", "--onlyvisible", "--name", "^Importer dans GUUU$", check=False))
    summary = wait(lambda: js("return document.querySelector('.import-summary')?.innerText.trim() || ''"))
    if summary != "Import terminé · Fichiers : 6 · Dossiers : 4":
        raise RuntimeError()


def hierarchy(js, click):
    global phase
    phase = "arborescence"
    selector = ".list .row > button:first-child"
    tree = {
        "Album": {"Extraits": {"film.webm": None}, "son.wav": None},
        "Notes": {"Vide": {}, "lecture.txt": None, "fiche.pdf": None},
        "lecture.txt": None, "photo.png": None,
    }

    def check(entries):
        rows = wait(lambda: js(f"""
            return {{items: [...document.querySelectorAll('{selector}')].map(b =>
              [b.querySelector('span').firstChild.textContent,
               b.querySelector('.entry-size').textContent === 'Dossier'])}};
        """))["items"]
        if len(rows) != len(entries) or dict(rows) != {k: v is not None for k, v in entries.items()}:
            raise RuntimeError()
        for index, (name, folder) in enumerate(rows, 1):
            if folder:
                click(f".list .row:nth-child({index}) > button:first-child")
                wait(lambda: js("return document.querySelector('main h1')?.textContent") == name)
                check(entries[name])
                click(".breadcrumbs button:last-of-type")
                wait(lambda: js("return document.querySelector('main h1')?.textContent") != name)

    check(tree)


def main(driver, native, binary, tool, mode=None):
    global phase
    home = Path.home().resolve()
    if (os.getenv("GUUU_ISOLATED") != "1" or not os.getenv("DBUS_SESSION_BUS_ADDRESS")
            or not os.getenv("DISPLAY") or Path.cwd() != home or home.parent != Path("/dev/shm")
            or any(key.startswith("GUUU_S3_") for key in os.environ)
            or not all(Path(arg).is_absolute() for arg in (driver, native, binary, tool))):
        raise RuntimeError()
    if mode == "--drive":
        import drive_window
        with desktop(driver, native, binary, drive=True) as controls:
            drive_window.check(*controls, wait, tool)
        return
    phase = "corpus"
    source = home / "corpus"
    corpus.create(source)
    for run in (1, 2):
        with desktop(driver, native, binary) as (js, click):
            if run == 1:
                import_mixed(js, tool, source)
            hierarchy(js, click)
            print(f"Session {run} · hiérarchie conforme", flush=True)
            phase = f"lecteurs session {run}"
            readers.check(js, click, wait)
            print(f"Session {run} · lecteurs validés", flush=True)
        if run == 1:
            phase = "déplacement du corpus"
            source.rename(home / "originaux-deplaces")


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except Exception as error:
        lines = ", ".join(f"{Path(frame.filename).name}:{frame.lineno}"
                          for frame in traceback.extract_tb(error.__traceback__)
                          if Path(frame.filename).name in {"readers.py", "qualify.py", "drive_window.py"})
        sys.exit(f"Échec pendant {phase} ({type(error).__name__}, {lines})")
