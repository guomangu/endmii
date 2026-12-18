"""Measure decoded frames and SRT pixels in an isolated Mutter/Xwayland session."""
import base64
import http.server
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[2]


def isolated():
    with tempfile.TemporaryDirectory(dir=ROOT) as home:
        env = dict(PATH="/usr/bin:/bin", HOME=home, TMPDIR=home, LANG="C.UTF-8",
                   XDG_RUNTIME_DIR=home, LIBGL_ALWAYS_SOFTWARE="1", NO_AT_BRIDGE="1",
                   GUUU_FULLSCREEN_TEST="1", GDK_BACKEND="x11", GIO_USE_VFS="local", GTK_USE_PORTAL="0")
        result = subprocess.run([
            "dbus-run-session", "--", "mutter", "--headless", "--wayland",
            "--virtual-monitor", "1440x960", "--wayland-display", "guuu",
            "--", sys.executable, "-IB", str(Path(__file__).resolve()), "--child"
        ], env=env, cwd=home, timeout=50, capture_output=True, text=True)
        if result.returncode or "FULLSCREEN_OK" not in result.stdout:
            raise SystemExit(result.stdout + result.stderr[-1600:])
        print(result.stdout.strip())


if __name__ != "__main__":
    raise SystemExit("Run directly")
if sys.argv[1:] != ["--child"]:
    isolated()
    sys.exit()

if os.environ.get("GUUU_FULLSCREEN_TEST") != "1" or Path.cwd().parent != ROOT:
    raise SystemExit("An isolated compositor is required")

import gi
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, Gdk, GLib, WebKit2
from PIL import Image

clip = subprocess.check_output([
    "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=blue:s=320x180:r=15:d=30",
    "-c:v", "libvpx", "-threads", "1", "-f", "webm", "pipe:1"
])
script = r"""
(async()=>{
  if(document.fullscreenEnabled) throw Error()
  window.toggle=()=>{
    const button=document.querySelector('#viewer-video-fullscreen')
    const r=button.getBoundingClientRect()
    const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
    if(!button.contains(hit)) return document.title='error icon'
    hit.click()
  }
  const {preview}=await import('./viewer.js')
  const files={'film.webm':new Blob([Uint8Array.from(atob('DATA'),c=>c.charCodeAt(0))]),
    'film.fr.srt':new Blob(['1\n00:00:00,000 --> 00:00:28,000\nBONJOUR GUUU'])}
  const entries=Object.entries(files).map(([name,file])=>({name,id:name,size:file.size}))
  await preview({access:'reader',preferences:{subtitle:'fr'},entries,read:id=>files[id]},entries[0])
  const v=document.querySelector('dialog video')
  v.muted=true
  await v.play()
  window.check=phase=>{
    const start=v.currentTime
    const timer=setInterval(()=>{
      if(v.paused || v.currentTime-start<(phase==='full'?4:3) || !v.videoWidth) return
      clearInterval(timer)
      const r=v.getBoundingClientRect()
      if(phase==='full' && !document.querySelector('dialog.gtk-fullscreen.gtk-idle')){
        document.title='error idle'
        return
      }
      document.title='frame '+JSON.stringify([phase,r.x,r.y,r.width,r.height,v.currentTime,v.textTracks[0]?.mode,v.textTracks[0]?.activeCues?.length])
    },150)
  }
  window.choose=index=>{
    const s=document.querySelector('select[data-track=subtitle]')
    s.value=index
    s.dispatchEvent(new Event('change'))
  }
  while(!document.querySelector('select[data-track=subtitle] option[value="0"]')) await new Promise(r=>setTimeout(r,100))
  choose(0)
  check('normal')
})().catch(e=>document.title='error '+e.name)
""".replace("DATA", base64.b64encode(clip).decode())


class Local(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT / "portable", **kwargs)

    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Local)
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}/"
view = WebKit2.WebView.new_with_context(WebKit2.WebContext.new_ephemeral())
manager = view.get_user_content_manager()
bridge = (ROOT / "desktop/src/fullscreen.js").read_text()
bridge = bridge.replace("__ROOT__", url).replace("__CAP__", "fixture")
manager.add_script(WebKit2.UserScript.new(bridge, WebKit2.UserContentInjectedFrames.TOP_FRAME,
                                         WebKit2.UserScriptInjectionTime.START, None, None))
manager.register_script_message_handler("guuuFullscreen")
view.get_settings().set_enable_fullscreen(False)
view.get_settings().set_media_playback_requires_user_gesture(False)
window = Gtk.Window()
window.set_default_size(1120, 760)
window.add(view)
window.show_all()
frames = {}


def js(code):
    view.evaluate_javascript(code, -1, None, None, None, None)


def request(_, message):
    state = message.get_js_value().to_string()
    if view.get_uri() == url and state == "fixture:true":
        window.fullscreen()
    elif view.get_uri() == url and state == "fixture:false":
        window.unfullscreen()


def title(widget, _):
    state = widget.get_title() or ""
    if state.startswith("error"):
        Gtk.main_quit()
    elif state.startswith("frame "):
        phase, x, y, w, h, time, mode, cues = json.loads(state[6:])
        width, height = view.get_allocated_width(), view.get_allocated_height()
        pix = Gdk.pixbuf_get_from_window(view.get_window(), 0, 0, width, height)
        image = Image.frombytes("RGB", (width, height), pix.get_pixels(),
                                "raw", "RGB", pix.get_rowstride())
        # Include the lower letterbox where WebKit places active captions.
        half = min(w / 2, h * 8 / 9)
        cx, cy = x + w / 2, y + h / 2
        crop = image.crop((cx - half * .9, cy - half * .48, cx + half * .9, y + h))
        colors = crop.getcolors(crop.width * crop.height)
        blue = sum(n for n, (r, g, b) in colors if b > 180 and r < 50 and g < 60)
        white = sum(n for n, rgb in colors if min(rgb) > 200)
        if phase in ("normal", "full") and (mode != "showing" or cues != 1):
            Gtk.main_quit()
            return
        frames[phase] = (width, height, blue, white, time)
        print(phase, frames[phase], mode, cues, flush=True)
        if phase == "normal":
            js("toggle()")
        elif phase == "off":
            js("document.querySelector('video').dispatchEvent(new PointerEvent('pointermove',{bubbles:true}))")
            GLib.timeout_add(350, lambda: js("toggle()"))
        elif phase == "full":
            js("choose(-1);check('off')")
        else:
            Gtk.main_quit()


def changed(widget, event):
    if event.changed_mask & Gdk.WindowState.FULLSCREEN:
        value = bool(event.new_window_state & Gdk.WindowState.FULLSCREEN)
        js("window.guuuFullscreenState('fixture'," + json.dumps(value) + ");" +
           ("check('full')" if value else "check('back')"))


def loaded(widget, event):
    if event == WebKit2.LoadEvent.FINISHED:
        GLib.timeout_add(700, lambda: js(script))


window.connect("window-state-event", changed)
manager.connect("script-message-received::guuuFullscreen", request)
view.connect("notify::title", title)
view.connect("load-changed", loaded)
view.load_uri(url)
GLib.timeout_add_seconds(25, Gtk.main_quit)
Gtk.main()
server.shutdown()
server.server_close()
assert list(frames) == ["normal", "full", "off", "back"], view.get_title()
normal, full, off, back = frames.values()
assert full[:2] == off[:2] == (1440, 960)
assert normal[:2] == back[:2] != full[:2]
assert min(frame[2] for frame in frames.values()) > 10000
assert full[2] > 900000
assert normal[3] > 50 and full[3] > off[3] + 100
assert normal[4] < full[4] < off[4] < back[4]
print("FULLSCREEN_OK")
