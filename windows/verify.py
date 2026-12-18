"""Contrôler le ZIP Windows du checkout courant sans lancer ses exécutables."""
import argparse
from pathlib import Path
import zipfile
import zlib

from package import verify


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--binaries", type=Path, help="Compilation de confiance à comparer")
    args = parser.parse_args()
    try:
        verify(args.archive, args.binaries)
    except (OSError, ValueError, zipfile.BadZipFile, zlib.error, EOFError) as exc:
        raise SystemExit("Archive Windows illisible ou endommagée") from exc
