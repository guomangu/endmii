"""Exercise Blob playback in isolated WebKitGTK with synthetic short media."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]


def isolated():
    with tempfile.TemporaryDirectory(dir=ROOT) as home:
        env = dict(PATH="/usr/bin:/bin", HOME=home, TMPDIR=home, LANG="C.UTF-8",
                   XDG_RUNTIME_DIR=home, LIBGL_ALWAYS_SOFTWARE="1", NO_AT_BRIDGE="1",
                   GUUU_SHORT_TEST="1", GDK_BACKEND="x11", GIO_USE_VFS="local", GTK_USE_PORTAL="0")
        config = Path(home) / "session.conf"
        config.write_text('<busconfig><type>session</type><listen>unix:tmpdir=' + home + '</listen><policy context="default"><allow send_destination="*"/><allow own="*"/><allow eavesdrop="true"/></policy></busconfig>')
        result = subprocess.run([
            "dbus-run-session", "--config-file", str(config), "--", "mutter", "--headless", "--wayland",
            "--virtual-monitor", "1440x960", "--wayland-display", "guuu",
            "--", sys.executable, "-IB", str(Path(__file__).resolve()), "--child"
        ], env=env, cwd=home, timeout=180, capture_output=True, text=True)
        if result.returncode or result.stdout.count("WEBKIT_OK short") != 5:
            raise SystemExit(result.stdout + result.stderr[-2400:])
        print(result.stdout.strip())


if __name__ != "__main__":
    raise SystemExit("Run directly")
if sys.argv[1:] != ["--child"]:
    isolated()
    sys.exit()

if os.environ.get("GUUU_SHORT_TEST") != "1" or Path.cwd().parent != ROOT:
    raise SystemExit("An isolated compositor is required")

sys.path.insert(0, str(Path(__file__).resolve().parent))
from webkit_media import run

def press_enter(window, view):
    # Only the isolated Mutter display started above receives this keystroke.
    import ctypes as c
    if not window.is_active():
        raise RuntimeError("Inactive test window")
    view.grab_focus()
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


SCRIPT = """
(async()=>{
  let result="autoplay", local="autoplay"
  const {preview,closeViewer}=await import('./viewer.js')
  for(const ext of ["EXT"]){
    const name='sample.'+ext
    const data=await (await fetch('/'+name)).blob()
    const entry={id:name,name,size:data.size,resume:0}
    for(const mode of ['local','viewer']){
      document.title=ext+' '+mode
      let v
      if(mode==='viewer'){
        if(FORCE){
          const play=HTMLMediaElement.prototype.play
          HTMLMediaElement.prototype.play=function(){
            HTMLMediaElement.prototype.play=play
            return Promise.reject(new DOMException('', 'NotAllowedError'))
          }
        }
        await preview({access:'reader',preferences:{},entries:[entry],
          signal:new AbortController().signal,read:async()=>data},entry)
        v=document.querySelector('dialog audio,dialog video')
      }else{
        v=document.createElement(data.type.startsWith('audio')?'audio':'video')
        document.body.append(v)
        v.src=URL.createObjectURL(data)
        try{await v.play()}catch(e){
          if(e.name!=='NotAllowedError') throw e
          local='gesture'
          const start=document.createElement('button')
          start.textContent='Lire le témoin'
          document.body.append(start)
          await new Promise((resolve,reject)=>{
            start.onclick=event=>event.isTrusted?v.play().then(resolve,reject):reject(Error())
            start.focus()
            document.title='REQUEST_PLAY'
          })
          start.remove()
        }
      }
      let trusted=false
      for(const t of [.2,2.1]){
        if(t>2){v.pause();v.currentTime=2;await v.play()}
        for(let i=0;i<80&&v.currentTime<t;i++){
          if(mode==='viewer' && t===.2 && result==='autoplay' && v.paused &&
             v.closest('dialog').innerText.includes('Lecture automatique bloquée')){
            const play=v.closest('dialog').querySelector('button[title="Lire (K)"]')
            if(play?.innerText!=='Lire' || !play.getClientRects().length) throw Error()
            result='gesture'
            play.addEventListener('click',e=>{trusted=e.isTrusted},{once:true})
            play.focus()
            if(document.activeElement!==play) throw Error()
            document.title='REQUEST_PLAY'
          }
          await new Promise(r=>setTimeout(r,100))
        }
        if(v.currentTime<t||v.videoWidth===0||result==="gesture"&&!trusted){
          document.title+=' '+[v.currentTime,v.paused,v.readyState,v.networkState,v.error?.code]
          throw Error()
        }
      }
      if(mode==='viewer') await closeViewer()
      else {v.pause();URL.revokeObjectURL(v.src);v.remove()}
    }
  }
  if(FORCE && result!=='gesture') throw Error()
  document.title='WEBKIT_OK short EXT local='+local+' viewer='+result+(FORCE?' (simulated refusal)':'')
})().catch(e=>document.title='WEBKIT_FAILED '+document.title+' '+e.name)
"""
root = Path.cwd() / "www"
root.mkdir()
(root / "portable").symlink_to(ROOT / "portable", target_is_directory=True)
for ext, audio, video in [
    ("wav", "pcm_s16le", None), ("mp3", "libmp3lame", None),
    ("webm", "libopus", "libvpx"), ("mp4", "aac", "libx264"),
]:
    args = ["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=5"]
    if video:
        args += ["-f", "lavfi", "-i", "color=blue:s=320x180:d=5", "-c:v", video]
    subprocess.run([*args, "-c:a", audio, "-threads", "1", f"sample.{ext}"], cwd=root, check=True)
    run(root, SCRIPT.replace("EXT", ext).replace("FORCE", "false"), press_enter)
run(root, SCRIPT.replace("EXT", "wav").replace("FORCE", "true"), press_enter)
