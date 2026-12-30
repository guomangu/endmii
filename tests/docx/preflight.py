"""Bounded, read-only inventory for a narrow transitional WordprocessingML profile."""
from collections import Counter
from hashlib import sha256
from io import BytesIO
import posixpath
import re
import stat
import struct
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

MIB = 1024 * 1024
CT = '{http://schemas.openxmlformats.org/package/2006/content-types}'
REL = '{http://schemas.openxmlformats.org/package/2006/relationships}'
OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
WORD = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
MIME = 'application/vnd.openxmlformats-officedocument.'
WML = MIME + 'wordprocessingml.'
RELS_TYPE = 'application/vnd.openxmlformats-package.relationships+xml'
MAIN = 'word/document.xml'
TYPES = {
    'officeDocument': (WML + 'document.main+xml', WORD + 'document'),
    'header': (WML + 'header+xml', WORD + 'hdr'),
    'footer': (WML + 'footer+xml', WORD + 'ftr'),
    'fontTable': (WML + 'fontTable+xml', WORD + 'fonts'),
    'theme': (MIME + 'theme+xml', '{http://schemas.openxmlformats.org/drawingml/2006/main}theme'),
    'extended-properties': (MIME + 'extended-properties+xml',
                            '{http://schemas.openxmlformats.org/officeDocument/2006/extended-properties}Properties'),
    'metadata/core-properties': ('application/vnd.openxmlformats-package.core-properties+xml',
                                 '{http://schemas.openxmlformats.org/package/2006/metadata/core-properties}coreProperties'),
}
for _part in ('styles', 'settings', 'numbering', 'comments', 'footnotes', 'endnotes', 'webSettings'):
    TYPES[_part] = (WML + _part + '+xml', WORD + _part)


def require(condition):
    if not condition:
        raise ValueError()


def safe_path(path):
    require(len(path) <= 256 and all(re.fullmatch(r'[a-zA-Z0-9_-][a-zA-Z0-9_.-]*', part)
                                    and not part.endswith('.') for part in path.split('/')))
    require(not re.search(r'vba|activex|embeddings|oleobject|customui', path, re.I))


def read_zip(data):
    require(isinstance(data, bytes) and 22 <= len(data) <= 16*MIB and data.startswith(b'PK\x03\x04'))
    # Bound the central directory before ZipFile allocates one object per entry.
    sig, disk, start, n, total, size, offset, comment = struct.unpack_from('<4s4H2IH', data, len(data)-22)
    require(sig == b'PK\x05\x06' and disk == start == comment == 0 and 0 < n == total <= 512)
    require(size <= 512*1024 and offset + size == len(data)-22)
    result, names, expanded = {}, set(), 0
    with ZipFile(BytesIO(data)) as archive:
        require(len(archive.infolist()) == n)
        for entry in archive.infolist():
            path = entry.filename
            require(entry.orig_filename == path and path.lower() not in names)
            names.add(path.lower())
            if path not in ('[Content_Types].xml', '_rels/.rels'):
                safe_path(path)
            require(stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG))
            require(not (entry.flag_bits & 1) and entry.compress_type in (ZIP_STORED, ZIP_DEFLATED))
            expanded += entry.file_size
            require(0 < entry.file_size <= min(8*MIB, 200*entry.compress_size) and expanded <= 32*MIB)
            result[path] = archive.read(entry)
            require(len(result[path]) == entry.file_size)
    return result


class BoundedTree(ET.TreeBuilder):
    def __init__(self, budget):
        super().__init__()
        self.budget = budget
        self.depth = 0

    def start(self, tag, attrs):
        self.depth += 1
        self.budget[0] -= 1 + len(attrs)
        require(self.depth <= 128 and self.budget[0] >= 0 and len(attrs) <= 128)
        require(tag.rsplit('}', 1)[-1].lower() not in {
            'object', 'oleobject', 'control', 'altchunk', 'instrtext', 'delinstrtext',
            'fldsimple', 'fldchar', 'script', 'hlinkclick', 'hlinkhover', 'include',
        })
        for key in attrs:
            require(key.rsplit('}', 1)[-1].lower() not in ('action', 'href', 'src', 'onload'))
        return super().start(tag, attrs)

    def end(self, tag):
        self.depth -= 1
        return super().end(tag)


def xml(raw, budget):
    text = raw.decode('utf-8-sig')
    require('\x00' not in text and '<!DOCTYPE' not in text and '<!ENTITY' not in text)
    declaration = re.match(r'<\?xml\s[^?]*\?>', text)
    if declaration:
        header = declaration.group()
        if 'encoding' in header:
            require(re.search(r"""encoding\s*=\s*['"]utf-8['"]""", header, re.I))
        text = text[declaration.end():]
    require('<?' not in text)
    return ET.fromstring(text, parser=ET.XMLParser(target=BoundedTree(budget)))


def content_types(root, files):
    require(root.tag == CT+'Types')
    defaults, overrides = {}, {}
    allowed = {mime for mime, _ in TYPES.values()} | {'application/xml', RELS_TYPE, 'image/png', 'image/jpeg'}
    for item in root:
        mime = item.attrib['ContentType']
        require(not len(item) and mime in allowed)
        if item.tag == CT+'Default':
            ext = item.attrib['Extension'].lower()
            require(ext in ('xml', 'rels', 'png', 'jpg', 'jpeg') and ext not in defaults)
            defaults[ext] = mime
        else:
            require(item.tag == CT+'Override')
            part = item.attrib['PartName']
            require(part.startswith('/') and part[1:] in files and part[1:] not in overrides)
            overrides[part[1:]] = mime
    return {path: overrides.get(path, defaults.get(path.rsplit('.', 1)[-1].lower())) for path in files}


def inventory(data):
    files = read_zip(data)
    manifest = '[Content_Types].xml'
    require({manifest, MAIN, '_rels/.rels'} <= files.keys())
    budget = [250000]
    roots = {p: xml(b, budget) for p, b in files.items() if p.endswith(('.xml', '.rels'))}
    types = content_types(roots[manifest], files)
    require(len(roots[MAIN].findall(WORD+'body')) == 1)
    relations, links = {}, {}
    for path, root in roots.items():
        if not path.endswith('.rels'):
            continue
        require(types[path] == RELS_TYPE and root.tag == REL+'Relationships')
        parent, name = posixpath.split(path)
        require(posixpath.basename(parent) == '_rels')
        source = posixpath.join(posixpath.dirname(parent), name[:-5])
        require(path == '_rels/.rels' or source in roots and source.endswith('.xml'))
        table = relations[path] = {}
        targets = links[source] = set()
        for item in root:
            require(item.tag == REL+'Relationship' and not len(item))
            require(item.get('TargetMode', 'Internal') == 'Internal')
            rid, kind, target = (item.attrib[k] for k in ('Id', 'Type', 'Target'))
            require(re.fullmatch(r'[A-Za-z_][A-Za-z0-9_.-]{0,127}', rid) and rid not in table)
            safe_path(target)
            dest = posixpath.join(posixpath.dirname(source), target)
            require(dest in files and dest != manifest)
            if kind == OFFICE+'image':
                raw = files[dest]
                require((types[dest] == 'image/png' and dest.endswith('.png') and raw.startswith(b'\x89PNG\r\n\x1a\n'))
                        or (types[dest] == 'image/jpeg' and dest.endswith(('.jpg', '.jpeg')) and raw.startswith(b'\xff\xd8\xff')))
            else:
                core = 'metadata/core-properties'
                key = core if kind == REL[1:-1]+'/'+core else kind.removeprefix(OFFICE)
                require(kind.startswith(OFFICE) or key == core and kind == REL[1:-1]+'/'+core)
                require(key in TYPES and (types[dest], roots[dest].tag) == TYPES[key])
                if key == 'officeDocument':
                    require(not source and dest == MAIN and dest not in targets)
            targets.add(dest)
            table[rid] = (kind, target)
    require(MAIN in links[''])
    visited, pending = set(), ['']
    while pending:
        source = pending.pop()
        if source not in visited:
            visited.add(source)
            pending.extend(links.get(source, ()))
    require(all(p in visited or p == manifest or p.endswith('.rels') for p in files))
    for path, root in roots.items():
        parent, name = posixpath.split(path)
        table = relations.get(posixpath.join(parent, '_rels', name+'.rels'), {})
        for item in root.iter():
            for attr, value in item.attrib.items():
                if attr.startswith('{'+OFFICE[:-1]+'}'):
                    require(value in table)
    return {'parts': {p: sha256(raw).hexdigest() for p, raw in files.items()},
            'elements': {p: dict(Counter(e.tag for e in root.iter())) for p, root in roots.items()},
            'relationships': relations}


def inspect_docx(data: bytes) -> dict:
    try:
        return inventory(data)
    except Exception:
        pass
    raise ValueError('Document DOCX refusé.')
