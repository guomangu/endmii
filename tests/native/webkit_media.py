"""Read sparse MKV and AVI fixtures through the embedded renderer in a disposable GTK context."""
import os
import sys
import http.server
import json
from pathlib import Path
import subprocess
import tempfile
import threading

import gi
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import GLib, Gtk, WebKit2

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = """
(async ({name,size,data,width,height,avi,originalMode})=>{
  const {preview,closeViewer}=await import('./viewer.js')
  let attempts=0
  if(originalMode){
    window.guuuFullscreen=()=>{}
    const src=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src')
    Object.defineProperty(HTMLMediaElement.prototype,'src',{...src,set(url){
      if(url.includes('/__media/')){
        attempts++
        if(originalMode==='failure')url='data:video/x-msvideo,broken'
      }
      src.set.call(this,url)
    }})
  }
  const original=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
  const entry={id:'film',name,size,resume:0}
  let reads=0
  const session={
    access:'reader',preferences:{},entries:[entry],signal:new AbortController().signal,
    read(){if(avi)return new Blob([original]);throw Error('Whole file requested')},
    async *chunks(id,index,{signal}){
      const part=4194304
      for(let offset=index*part;offset<size;offset+=part){
        signal.throwIfAborted()
        if(++reads>48) throw Error('Read limit')
        const b=new Uint8Array(Math.min(part,size-offset))
        if(!offset)b.set(original)
        yield b
      }
    }
  }
  await preview(session,entry)
  const {continuous}=await import('./tests/remux-probe.mjs')
  const v=document.querySelector('dialog video')
  // The muxer may pad the last audio packet. Never accept cumulative drift.
  const expected=avi?24:40
  let drift
  function observeDuration(){
    if(v.readyState>=1 && Number.isFinite(v.duration) && v.duration>0 &&
       Math.abs(v.duration-expected)>0.25) drift??=[v.currentTime,v.duration]
  }
  function checkDuration(){
    observeDuration()
    if(drift || !Number.isFinite(v.duration) || v.duration<=0)
      throw Error('duration '+expected+' at '+(drift||[v.currentTime,v.duration]))
  }
  v.addEventListener('durationchange',observeDuration)
  v.addEventListener('timeupdate',observeDuration)
  const time=await continuous(v,{width,height})
  checkDuration()
  document.title='STATE '+name+' seek'
  v.currentTime=14
  const wait=async()=>{
    for(let i=0;i<80;i++){
      await new Promise(resolve=>setTimeout(resolve,150))
      if(!v.seeking && !v.paused && v.readyState>=2 && v.currentTime>14.3 && v.currentTime<15.9)return
    }
    throw Error('seek '+v.currentTime)
  }
  await wait()
  checkDuration()
  if(!avi){
    const audio=document.querySelector('select[data-track=audio]')
    audio.selectedIndex=1
    audio.dispatchEvent(new Event('change'))
    await wait()
    checkDuration()
    if(audio.selectedIndex!==1 || !v.textTracks.length || !reads) throw Error('tracks')
  }
  if(reads>48) throw Error('read limit')
  if(originalMode){
    const url=v.src
    if(attempts!==1 || url.includes('/__media/')!==(originalMode==='native'))throw Error('wrong transport '+attempts)
    if(originalMode==='native'){
      if(!v.audioTracks?.length) throw Error('missing audio')
      await closeViewer()
      if((await fetch(url)).ok)throw Error('revoked media URL still accessible')
    }
  }
  document.title='WEBKIT_OK '+[name,width,height,time.toFixed(2),reads,originalMode||'remux']
})(SAMPLE).catch(e=>document.title='WEBKIT_FAILED '+e.message)
"""

def run(directory, script, gesture=None):
    def handler(*args, **kwargs):
        return http.server.SimpleHTTPRequestHandler(*args, directory=directory, **kwargs)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    view = WebKit2.WebView.new_with_context(WebKit2.WebContext.new_ephemeral())
    view.get_settings().set_media_playback_requires_user_gesture(False)
    window = Gtk.Window()
    window.add(view)
    window.show_all()

    def loaded(widget, event):
        # Let the WebView become visible before exercising autoplay.
        if event == WebKit2.LoadEvent.FINISHED:
            GLib.timeout_add(1300, lambda: widget.evaluate_javascript(script, -1, None, None, None, None))

    def title(widget, _):

        if gesture and widget.get_title() == "REQUEST_PLAY":
            gesture(window, widget)
        elif (widget.get_title() or "").startswith("WEBKIT_"):
            Gtk.main_quit()

    view.connect("load-changed", loaded)
    view.connect("notify::title", title)
    view.load_uri(f"http://127.0.0.1:{server.server_port}/portable/")
    def timeout():
        Gtk.main_quit()
        return GLib.SOURCE_CONTINUE

    timer = GLib.timeout_add_seconds(70, timeout)
    Gtk.main()
    GLib.source_remove(timer)
    result = view.get_title() or ""
    window.destroy()
    server.shutdown()
    server.server_close()
    if not result.startswith("WEBKIT_OK "):
        raise SystemExit("Échec du test WebKitGTK " + result)
    print(result)

def isolated():
    with tempfile.TemporaryDirectory(dir=ROOT) as home:
        env = dict(PATH="/usr/bin:/bin", HOME=home, TMPDIR=home, LANG="C.UTF-8",
                   XDG_RUNTIME_DIR=home, LIBGL_ALWAYS_SOFTWARE="1", NO_AT_BRIDGE="1",
                   GUUU_REMUX_TEST="1", GDK_BACKEND="x11", GIO_USE_VFS="local", GTK_USE_PORTAL="0")
        config = Path(home) / "session.conf"
        config.write_text('<busconfig><type>session</type><listen>unix:tmpdir=' + home + '</listen><policy context="default"><allow send_destination="*"/><allow own="*"/><allow eavesdrop="true"/></policy></busconfig>')
        result = subprocess.run([
            "dbus-run-session", "--config-file", str(config), "--", "mutter", "--headless", "--wayland",
            "--virtual-monitor", "1440x960", "--wayland-display", "guuu",
            "--", sys.executable, "-IB", str(Path(__file__).resolve()), "--child"
        ], env=env, cwd=home, timeout=400, capture_output=True, text=True)
        if result.returncode or result.stdout.count("WEBKIT_OK ") != 6:
            raise SystemExit(result.stdout + result.stderr[-2400:])
        print(result.stdout.strip())


if __name__ == "__main__":
    if sys.argv[1:] == ["--mutter"]:
        isolated()
        sys.exit()
    with tempfile.TemporaryDirectory() as root:
        (Path(root) / "portable").symlink_to(ROOT / "portable", target_is_directory=True)
        for args in ([], ["--ac3"], ["--avi"], ["--avi", "--extra"]):
            sample = subprocess.check_output(
                ["node", "portable/tests/remux-browser.mjs", "--webkit-sample", *args], cwd=ROOT
            )
            fixture = json.loads(sample)
            run(root, SCRIPT.replace("SAMPLE", json.dumps(fixture)))
            if "--extra" in args:
                for mode in ("native", "failure"):
                    fixture["originalMode"] = mode
                    run(root, SCRIPT.replace("SAMPLE", json.dumps(fixture)))
