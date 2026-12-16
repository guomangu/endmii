"""Generate disposable mixed inputs without reading user files or accessing S3."""
import subprocess
import sys
from pathlib import Path

import cairo


def media(target, source, *options):
    subprocess.run(
        ["ffmpeg", "-nostdin", "-loglevel", "error", "-n", "-f", "lavfi",
         "-i", source, *options, str(target)], check=True,
    )


def create(root):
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
