"""Contrôle hors ligne des ressources du Drive Linux, sans exécuter le binaire."""
import mmap
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
if len(sys.argv) != 2:
    sys.exit("Usage : python3 packaging/check-drive.py CHEMIN_DU_BINAIRE")
with open(sys.argv[1], "rb") as binary:
    if not binary.seek(0, 2):
        sys.exit("Binaire vide.")
    with mmap.mmap(binary.fileno(), 0, access=mmap.ACCESS_READ) as app:
        # Private Vue and companion assets stay embedded in the Linux desktop.
        names = ["desktop/src/keyring.js", "desktop/src/fullscreen.js", "desktop/src/journal.js",
                 "desktop/src/directory.js", "desktop/src/local_state.js", "portable/index.html", "ui/dist/index.html",
                 "target/transfer/runner.cjs"]
        names.extend("web/companion/" + name for name in
                     ("index.html", "style.css", "app.js", "windows.js"))
        for pattern in ("portable/*.js", "portable/*.css", "ui/dist/assets/index-*.js",
                        "ui/dist/assets/index-*.css", "ui/dist/assets/manrope-*.woff2"):
            matches = list(root.glob(pattern))
            if not matches:
                sys.exit(f"Ressources locales absentes ({pattern}).")
            names.extend(str(path.relative_to(root)) for path in matches)
        for name in names:
            source = root / name
            if source.is_symlink() or not source.is_file():
                sys.exit(f"Ressource absente ou indirecte ({name}).")
            data = source.read_bytes()
            if not data or app.find(data) < 0:
                sys.exit(f"Ressource du bureau absente ou périmée ({name}). Recompiler guuu-desktop.")
        if app.find(b"/usr/bin/secret-tool") < 0:
            sys.exit("Commande du trousseau Linux introuvable dans guuu-desktop.")
