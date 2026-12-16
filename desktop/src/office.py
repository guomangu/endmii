"""Lecture passive des seules parties XML nécessaires. Aucune extraction."""
import re
import sys
import xml.etree.ElementTree as ET
import zipfile


class PassiveTree(ET.TreeBuilder):
    def doctype(self, *args):
        raise ValueError("DTD")


def require(ok):
    if not ok:
        raise ValueError("format")


def tag(node):
    return node.tag.rsplit("}", 1)[-1]


def nodes(root, name):
    return (n for n in root.iter() if tag(n) == name)


def runs(root):
    return "".join(n.text or "" for n in nodes(root, "t"))


def extract(archive, fmt):
    entries = archive.infolist()
    names = set(archive.namelist())
    require(len(entries) == len(names) <= 4096)
    require(sum(i.file_size for i in entries) <= 128 << 20)
    require(all(not i.flag_bits & 1 and i.compress_type in (0, 8)
                and i.filename == i.orig_filename for i in entries))
    remaining = 32 << 20
    output = bytearray()

    def xml(path):
        nonlocal remaining
        size = archive.getinfo(path).file_size
        require(0 < size <= min(remaining, 8 << 20))
        remaining -= size
        raw = archive.read(path)
        require(len(raw) == size)
        return ET.fromstring(raw, parser=ET.XMLParser(target=PassiveTree()))

    def emit(text):
        output.extend(text.encode("utf-8"))
        require(len(output) <= 2 << 20)

    def numbered(pattern):
        found = [(int(m[1]), n) for n in names if (m := re.fullmatch(pattern, n))]
        require(0 < len(found) <= 1024)
        return [name for _, name in sorted(found)]

    if fmt == "docx":
        for p in nodes(xml("word/document.xml"), "p"):
            emit(runs(p) + "\n")
    elif fmt in ("odt", "ods", "odp"):
        for p in xml("content.xml").iter():
            if tag(p) in ("h", "p"):
                emit("".join(p.itertext()) + "\n")
    elif fmt == "pptx":
        slides = numbered(r"ppt/slides/slide([0-9]+)\.xml")
        if "ppt/presentation.xml" in names and "ppt/_rels/presentation.xml.rels" in names:
            links = {r.get("Id"): r.get("Target") for r in xml("ppt/_rels/presentation.xml.rels")
                     if r.get("TargetMode", "Internal") == "Internal"}
            ordered = []
            for item in nodes(xml("ppt/presentation.xml"), "sldId"):
                key = next(v for k, v in item.attrib.items() if k.endswith("}id"))
                target = links[key]
                part = target[1:] if target.startswith("/") else "ppt/" + target
                require(part in slides and part not in ordered)
                ordered.append(part)
            require(ordered)
            slides = ordered
        for index, path in enumerate(slides, 1):
            emit(f"Diapositive {index}\n")
            for p in nodes(xml(path), "p"):
                emit(runs(p) + "\n")
    elif fmt == "xlsx":
        strings = []
        if "xl/sharedStrings.xml" in names:
            strings = [runs(s) for s in nodes(xml("xl/sharedStrings.xml"), "si")]
        for index, path in enumerate(numbered(r"xl/worksheets/sheet([0-9]+)\.xml"), 1):
            emit(f"Feuille {index}\n")
            for row in nodes(xml(path), "row"):
                sep = ""
                for cell in row:
                    if tag(cell) != "c":
                        continue
                    value = next((v.text or "" for v in cell if tag(v) == "v"), "")
                    if cell.get("t") == "s":
                        require(value.isdecimal() and int(value) < len(strings))
                        value = strings[int(value)]
                    elif cell.get("t") == "inlineStr":
                        value = runs(cell)
                    emit(sep + value)
                    sep = "\t"
                emit("\n")
    else:
        raise ValueError("format")
    require(output.strip())
    return output


if __name__ == "__main__":
    try:
        with zipfile.ZipFile(sys.argv[2]) as source:
            sys.stdout.buffer.write(extract(source, sys.argv[1]))
    except Exception:
        sys.exit(1)
