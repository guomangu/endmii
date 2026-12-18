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
        for name in ("desktop/src/keyring.js", "portable/app.js", "portable/local-profiles.js", "portable/browser-password.js",
                     "portable/index.html"):
            data = (root / name).read_bytes()
            if not data or app.find(data) < 0:
                sys.exit(f"Ressource du Drive absente ou périmée ({name}). Recompiler guuu-desktop.")
        if app.find(b"/usr/bin/secret-tool") < 0:
            sys.exit("Commande du trousseau Linux introuvable dans guuu-desktop.")
