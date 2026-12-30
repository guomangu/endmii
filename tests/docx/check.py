"""Triage local par contenu et comparaison stricte de copies DOCX."""
import json
import os
import stat
import sys

from preflight import inspect_docx

LIMIT = 16 * 1024 * 1024
OLE = bytes.fromhex("d0cf11e0a1b11ae1")


def read_regular(path):
    info = os.stat(path, follow_symlinks=False)
    if not stat.S_ISREG(info.st_mode) or info.st_size > LIMIT:
        raise ValueError("Source refusée")
    flags = os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_NOFOLLOW", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        opened = os.fstat(stream.fileno())
        if (not stat.S_ISREG(opened.st_mode) or not os.path.samestat(info, opened)
                or opened.st_size > LIMIT):
            raise ValueError("Source refusée")
        data = stream.read(LIMIT + 1)
        if len(data) != opened.st_size:
            raise ValueError("Taille instable")
        return data


def classify(data: bytes) -> str:
    """Reconnaissance indicative uniquement. Aucun lien n'est résolu."""
    if not data or len(data) > LIMIT:
        return "unknown"
    if data.startswith(b"%PDF-"):
        return "pdf"
    if data.startswith(OLE):
        return "ole"
    if data.startswith(b"PK\x03\x04"):
        try:
            inspect_docx(data)
        except ValueError:
            return "unknown"
        return "docx"
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return "unknown"
    if any(ord(c) < 32 and c not in "\t\n\r" for c in text):
        return "unknown"
    stripped = text.strip()
    if stripped[:32].lower().startswith(("http://", "https://", "[internetshortcut]")):
        return "shortcut"
    if stripped.startswith("{"):
        # Les pointeurs Google sont petits. Ne pas charger un grand arbre JSON.
        if len(data) > 256 * 1024:
            return "unknown"
        try:
            obj = json.loads(stripped)
        except (ValueError, RecursionError):
            return "text"
        if isinstance(obj, dict) and any(
            isinstance(obj.get(k), str) and obj[k]
            for k in ("url", "doc_id", "resource_id", "resourceId")
        ):
            return "shortcut"
    return "text"


def compare(before: bytes, after: bytes) -> dict:
    """Seuls les décomptes sortent du banc, jamais les identifiants OOXML."""
    if max(len(before), len(after)) > LIMIT:
        raise ValueError("Taille excessive")
    left, right = inspect_docx(before), inspect_docx(after)
    old, new = left["parts"], right["parts"]

    def changed(field):
        a, b = left[field], right[field]
        return sum(a.get(k, {}) != b.get(k, {}) for k in a.keys() | b.keys())

    return {
        "added": len(new.keys() - old.keys()),
        "removed": len(old.keys() - new.keys()),
        "modified": sum(old[k] != new[k] for k in old.keys() & new.keys()),
        "elements": changed("elements"),
        "relationships": changed("relationships"),
        "identical": before == after,
    }


def main(args):
    try:
        if len(args) not in (1, 2):
            raise ValueError("Arguments invalides")
        source = read_regular(args[0])
        if len(args) == 1:
            kind = classify(source)
            print(json.dumps({"kind": kind}))
            return 0 if kind == "docx" else 2
        result = compare(source, read_regular(args[1]))
        print(json.dumps(result))
        return 0 if result["identical"] else 1
    except (ValueError, OSError):
        print(json.dumps({"kind": "unknown"}))
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
