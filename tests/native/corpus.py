"""Generate disposable mixed inputs without reading user files or accessing S3."""
import subprocess
import sys
from pathlib import Path

try:
    import cairo
except ImportError as exc:
    raise SystemExit("Pycairo requis (Debian : python3-cairo, Fedora : python3-cairo).") from exc


def run(tool, *args, timeout=10):
    # Même installation système que celle appelée par le bureau.
    binary = f"/usr/bin/{tool}"
    try:
        result = subprocess.run(
            [binary, "-hide_banner", *args], check=True, timeout=timeout,
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            encoding="utf-8", errors="replace",
        )
    except FileNotFoundError as exc:
        raise SystemExit(f"{binary} absent. Installer ffmpeg (Debian) ou ffmpeg-free (Fedora).") from exc
    except subprocess.TimeoutExpired as exc:
        raise SystemExit(f"{tool} {args[0]} interrompu après {timeout} s.") from exc
    except subprocess.CalledProcessError as exc:
        raise SystemExit(f"{tool} {args[0]} a échoué ({exc.returncode}) : {exc.stdout[-800:]}") from exc
    except OSError as exc:
        raise SystemExit(f"Impossible d’exécuter {binary} : {exc.strerror}") from exc
    return result.stdout


def prerequisites():
    encoders = {cols[1] for line in run("ffmpeg", "-encoders").splitlines()
                if len(cols := line.split()) >= 2 and cols[0][0] in "VA"}
    missing = {"libvpx", "png", "pcm_s16le"} - encoders
    if missing:
        raise SystemExit("Encodeurs FFmpeg manquants : " + ", ".join(sorted(missing)))
    for tool in ("ffprobe", "ffmpeg"):
        inputs = run(tool, "-protocols").partition("Input:")[2].partition("Output:")[0]
        if "fd" not in inputs.split():
            raise SystemExit(f"{tool} sans protocole d’entrée fd requis pour la qualification GUUU.")


def media(target, source, *options):
    run("ffmpeg", "-nostdin", "-loglevel", "error", "-n", "-f", "lavfi",
        "-i", source, *options, str(target), timeout=60)


def create(root):
    prerequisites()
    root.mkdir(mode=0o700)
    album = root / "Album"
    clips = album / "Extraits"
    clips.mkdir(parents=True)
    notes = root / "Notes"
    (notes / "Vide").mkdir(parents=True)
    (root / "lecture.txt").write_text("Autre document", encoding="utf-8")
    (notes / "lecture.txt").write_text("Lecture GUUU <b>texte</b>", encoding="utf-8")
    with cairo.PDFSurface(str(notes / "fiche.pdf"), 420, 297) as pdf:
        ctx = cairo.Context(pdf)
        ctx.set_font_size(22)
        for page in (1, 2):
            ctx.move_to(40, 100)
            ctx.show_text(f"GUUU / Page {page}")
            ctx.show_page()
    media(root / "photo.png", "testsrc=size=320x240", "-frames:v", "1")
    media(album / "son.wav", "sine=frequency=340:duration=5")
    media(clips / "film.webm", "testsrc2=size=480x270:rate=24:duration=7",
          "-c:v", "libvpx", "-threads", "2")


if __name__ == "__main__":
    create(Path(sys.argv[1]))
