"""Read a sparse MKV through the embedded renderer in a disposable GTK context."""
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
(async ({name,size,data})=>{
  const {preview}=await import('./viewer.js')
  const original=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
  const entry={id:'film',name,size,resume:0}
  let reads=0, seek=false, changed=false
  const session={
    access:'reader',preferences:{},entries:[entry],signal:new AbortController().signal,
    read(){throw Error('Whole file requested')},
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
  const timer=setInterval(()=>{
    const v=document.querySelector('dialog video')
    const audio=document.querySelector('select[data-track=audio]')
    if(v) document.title='STATE '+[v.currentTime,v.paused,v.readyState,v.videoWidth,audio?.selectedIndex,v.textTracks.length,reads,v.error?.code]
    if(!v || !audio || v.seeking || v.paused || v.readyState<2)return
    if(!seek && v.currentTime>.2){ seek=true;v.currentTime=14;return }
    if(seek && v.currentTime>14.1 && !changed){
      changed=true
      audio.selectedIndex=1
      audio.dispatchEvent(new Event('change'))
      return
    }
    if(changed && v.currentTime>14.7 && v.currentTime<19 && v.videoWidth===320 &&
       audio.selectedIndex===1 && v.textTracks.length && reads>0 && reads<=48){
      clearInterval(timer)
      document.title='WEBKIT_OK '+reads
    }
  },150)
})(SAMPLE).catch(()=>document.title='WEBKIT_FAILED')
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

    timer = GLib.timeout_add_seconds(30, timeout)
    Gtk.main()
    GLib.source_remove(timer)
    result = view.get_title() or ""
    window.destroy()
    server.shutdown()
    server.server_close()
    if not result.startswith("WEBKIT_OK "):
        raise SystemExit("Échec du test WebKitGTK " + result)
    print(result)

if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as root:
        (Path(root) / "portable").symlink_to(ROOT / "portable", target_is_directory=True)
        sample = subprocess.check_output(
            ["node", "portable/tests/remux-browser.mjs", "--webkit-sample"], cwd=ROOT
        )
        run(root, SCRIPT.replace("SAMPLE", json.dumps(json.loads(sample))))
