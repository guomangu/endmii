"""Verify URI activation in a private Xwayland, D-Bus and AT-SPI session."""
import atexit
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from xml.sax.saxutils import escape


def isolated(binary):
    with tempfile.TemporaryDirectory() as home:
        services = Path(home) / "services"
        services.mkdir()
        shutil.copy("/usr/share/dbus-1/services/org.a11y.Bus.service", services)
        config = Path(home) / "bus.conf"
        config.write_text(f"""<busconfig><type>session</type>
        <servicedir>{escape(str(services))}</servicedir>
        <listen>unix:tmpdir={escape(home)}</listen><auth>EXTERNAL</auth>
        <policy context="default"><allow send_destination="*"/>
        <allow receive_sender="*"/><allow own="*"/></policy></busconfig>""")
        env = dict(PATH="/usr/bin:/bin", HOME=home, TMPDIR=home, XDG_RUNTIME_DIR=home,
                   LANG="C.UTF-8", LIBGL_ALWAYS_SOFTWARE="1", GDK_BACKEND="x11",
                   GSETTINGS_BACKEND="memory", GIO_USE_VFS="local", GTK_USE_PORTAL="0",
                   GUUU_ACTIVATION_TEST="1")
        subprocess.run([
            "dbus-run-session", "--config-file", str(config), "--",
            "mutter", "--headless", "--wayland", "--virtual-monitor", "1440x960",
            "--wayland-display", "guuu", "--", sys.executable, "-IB",
            str(Path(__file__).resolve()), "--child", str(binary),
        ], env=env, cwd=home, check=True, timeout=100)


if __name__ != "__main__":
    raise SystemExit("Run directly")
if len(sys.argv) == 2:
    isolated(Path(sys.argv[1]).resolve(strict=True))
    sys.exit()
if (len(sys.argv) != 3 or sys.argv[1] != "--child" or
        os.getenv("GUUU_ACTIVATION_TEST") != "1" or Path.cwd() != Path.home()):
    raise SystemExit("Usage: python3 tests/native/activation.py GUUU_DESKTOP")

import gi
gi.require_version("Atspi", "2.0")
gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Atspi, Gio, GLib, Gtk, Gdk

registry = subprocess.Popen(["/usr/libexec/at-spi2-registryd"])
@atexit.register
def stop_registry():
    registry.terminate()
    registry.wait(timeout=5)


time.sleep(.3)
Atspi.init()
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
desktop = Atspi.get_desktop(0)


def walk(node):
    yield node
    for i in range(node.get_child_count()):
        child = node.get_child_at_index(i)
        if child:
            yield from walk(child)


def escape_key():
    import ctypes as c
    x = c.CDLL("libX11.so.6")
    xt = c.CDLL("libXtst.so.6")
    x.XOpenDisplay.restype = c.c_void_p
    display = c.c_void_p(x.XOpenDisplay(None))
    if not display:
        raise RuntimeError("Missing test display")
    try:
        key = x.XKeysymToKeycode(display, 0xff1b)
        for down in (1, 0):
            if not xt.XTestFakeKeyEvent(display, key, down, c.c_ulong(0)):
                raise RuntimeError("XTest failed")
        x.XSync(display, 0)
    finally:
        x.XCloseDisplay(display)


def owner():
    result = bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus",
                           "org.freedesktop.DBus", "GetConnectionUnixProcessID",
                           GLib.Variant("(s)", ("app.guuu.Drive",)), None,
                           Gio.DBusCallFlags.NONE, 1500, None)
    return result.unpack()[0]


def wait_for(process, opened):
    deadline = time.monotonic() + 16
    state = "window"
    context = GLib.MainContext.default()
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Drive closed unexpectedly")
        while context.pending():
            context.iteration(False)
        time.sleep(.2)
        try:
            for i in range(desktop.get_child_count()):
                app = desktop.get_child_at_index(i)
                if not app or app.get_process_id() != process.pid:
                    continue
                nodes = list(walk(app))
                fields = [n for n in nodes if n.get_role() == Atspi.Role.PASSWORD_TEXT
                          and n.get_name().startswith("Code ou lien privé")]
                state = "paste" if fields else "login"
                if opened:
                    if len(fields) != 1:
                        continue
                    field = fields[0]
                    if not field.get_state_set().contains(Atspi.StateType.FOCUSED):
                        state = "focus"
                        continue
                    if field.get_character_count() != 0:
                        raise RuntimeError("Unexpected paste data")
                elif fields or not any(n.get_name() == "Identifiant" for n in nodes):
                    continue
                if owner() != process.pid:
                    raise RuntimeError("Wrong D-Bus owner")
                return
        except GLib.Error:
            state = "accessibility or bus"
    raise RuntimeError(f"Expected open={opened}, last state={state}")


# Refuse silent clipboard reads. Only supply a synthetic marker if requested.
requests = []
clipboard = Gtk.Invisible.new()
clipboard.realize()


def selection_get(widget, data, info, stamp):
    requests.append(info)
    data.set_text("GUUU_SYNTHETIC_CLIPBOARD", -1)


clipboard.connect("selection-get", selection_get)
for index, target in enumerate(("UTF8_STRING", "STRING", "TEXT", "text/plain", "text/plain;charset=utf-8")):
    Gtk.selection_add_target(clipboard, Gdk.SELECTION_CLIPBOARD, Gdk.Atom.intern(target, False), index)
if not Gtk.selection_owner_set(clipboard, Gdk.SELECTION_CLIPBOARD, Gdk.CURRENT_TIME):
    raise RuntimeError("Cannot own isolated clipboard")


# Mutter can mirror the selection to Wayland when ownership changes.
# Drain this traffic before starting the process under test.
for _ in range(20):
    while GLib.MainContext.default().pending():
        GLib.MainContext.default().iteration(False)
    time.sleep(.05)
probe = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
if probe.wait_for_text() != "GUUU_SYNTHETIC_CLIPBOARD" or not requests:
    raise RuntimeError("Clipboard control failed")
requests.clear()
command = [sys.argv[2], "--drive", "guuu://open"]
with subprocess.Popen(command) as process:
    try:
        wait_for(process, True)
        print("COLD_OK", flush=True)
        escape_key()
        wait_for(process, False)
        subprocess.run(command, timeout=8, check=True)
        wait_for(process, True)
        print("WARM_OK", flush=True)
        if requests:
            raise RuntimeError("Unexpected clipboard request")
        if probe.wait_for_text() != "GUUU_SYNTHETIC_CLIPBOARD" or not requests:
            raise RuntimeError("Clipboard owner changed")
        print("CLIPBOARD_OK", flush=True)
    finally:
        process.terminate()
        process.wait(timeout=5)
