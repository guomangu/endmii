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
        result = subprocess.run([
            "dbus-run-session", "--", "mutter", "--headless", "--wayland",
            "--virtual-monitor", "1440x960", "--wayland-display", "guuu",
            "--", sys.executable, "-IB", str(Path(__file__).resolve()), "--child"
        ], env=env, cwd=home, timeout=50, capture_output=True, text=True)
        if result.returncode or result.stdout.count("WEBKIT_OK short") != 4:
            raise SystemExit(result.stdout + result.stderr[-1600:])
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

SCRIPT = """
(async()=>{
  const {preview,closeViewer}=await import('./viewer.js')
  for(const ext of ["EXT"]){
    const name='sample.'+ext
    const data=await (await fetch('/'+name)).blob()
    const entry={id:name,name,size:data.size,resume:0}
    for(const mode of ['local','viewer']){
      document.title=ext+' '+mode
      let v
      if(mode==='viewer'){
        await preview({access:'reader',preferences:{},entries:[entry],
          signal:new AbortController().signal,read:async()=>data},entry)
        v=document.querySelector('dialog audio,dialog video')
      }else{
        v=document.createElement(data.type.startsWith('audio')?'audio':'video')
        document.body.append(v)
        v.src=URL.createObjectURL(data)
        await v.play()
      }
      for(const t of [.2,2.1]){
        if(t>2){v.pause();v.currentTime=2;await v.play()}
        for(let i=0;i<80&&v.currentTime<t;i++)await new Promise(r=>setTimeout(r,100))
        if(v.currentTime<t||v.videoWidth===0){
          document.title+=' '+[v.currentTime,v.paused,v.readyState,v.networkState,v.error?.code]
          throw Error()
        }
      }
      if(mode==='viewer') await closeViewer()
      else {v.pause();URL.revokeObjectURL(v.src);v.remove()}
    }
  }
  document.title='WEBKIT_OK short EXT'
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
    run(root, SCRIPT.replace("EXT", ext))
