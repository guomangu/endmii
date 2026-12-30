"""Small deterministic WordprocessingML Transitional fixtures, generated in memory."""
from io import BytesIO
from struct import pack
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
from zlib import compress, crc32

BASE = 'http://schemas.openxmlformats.org/'
W = BASE + 'wordprocessingml/2006/main'
R = BASE + 'officeDocument/2006/relationships'
DRAWING = BASE + 'drawingml/2006/'
MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
FEATURES = dict(t='tableau', i='image', l='liste', h='entete', n='note',
                s='sections', r='revisions', c='commentaire')
CASES = (
    '', *FEATURES,
    'ti', 'tl', 'th', 'tn', 'ts', 'tr', 'tc', 'il', 'ih', 'is', 'ic',
    'ln', 'lr', 'lc', 'hs', 'hn', 'ns', 'rc', 'tnc', 'ihs', 'lrc', 'thns',
    'tilhnsrc',
)


def png():
    """Two-by-two RGB checkerboard. Each scanline begins with a filter byte."""
    def chunk(tag, data):
        return pack('>I', len(data)) + tag + data + pack('>I', crc32(tag + data))

    blue, gold = bytes.fromhex('204484'), bytes.fromhex('efb240')
    pixels = b'\0' + blue + gold + b'\0' + gold + blue
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', pack('>IIBBBBB', 2, 2, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', compress(pixels)) + chunk(b'IEND', b''))


def relationships(entries):
    rows = ''.join(f'<Relationship Id="r{kind}" Type="{R}/{kind}" Target="{target}"/>'
                   for kind, target in entries)
    return f'<Relationships xmlns="{BASE}package/2006/relationships">{rows}</Relationships>'


def paragraph(text):
    return f'<w:p><w:r><w:t>{text}</w:t></w:r></w:p>'


def table():
    merged = '<w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>' + paragraph('Total') + '</w:tc>'
    cells = ''.join('<w:tc>' + paragraph(value) + '</w:tc>' for value in ('Un', 'Deux'))
    return ('<w:tbl><w:tblPr><w:tblW w:w="4800" w:type="dxa"/></w:tblPr>'
            '<w:tblGrid><w:gridCol w:w="2400"/><w:gridCol w:w="2400"/></w:tblGrid>'
            f'<w:tr>{merged}</w:tr><w:tr>{cells}</w:tr></w:tbl>')


def floating_image():
    return f"""<w:p><w:r><w:drawing>
<wp:anchor xmlns:wp="{DRAWING}wordprocessingDrawing" xmlns:a="{DRAWING}main"
 xmlns:pic="{DRAWING}picture" simplePos="0" relativeHeight="1"
 behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">
<wp:simplePos x="0" y="0"/>
<wp:positionH relativeFrom="margin"><wp:align>right</wp:align></wp:positionH>
<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>
<wp:extent cx="457200" cy="457200"/><wp:wrapSquare wrapText="bothSides"/>
<wp:docPr id="1" name="Damier"/>
<a:graphic><a:graphicData uri="{DRAWING}picture"><pic:pic>
<pic:nvPicPr><pic:cNvPr id="2" name="image1.png"/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="rimage"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="457200" cy="457200"/></a:xfrm>
<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
</pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>"""


def numbering():
    levels = ''.join(
        f'<w:lvl w:ilvl="{level}"><w:start w:val="1"/><w:numFmt w:val="decimal"/>'
        f'<w:lvlText w:val="{pattern}"/><w:pPr><w:ind w:left="{720*(level+1)}" '
        'w:hanging="360"/></w:pPr></w:lvl>'
        for level, pattern in enumerate(('%1.', '%1.%2.')))
    return (f'<w:numbering xmlns:w="{W}"><w:abstractNum w:abstractNumId="0">'
            f'<w:multiLevelType w:val="multilevel"/>{levels}</w:abstractNum>'
            '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>')


def fixture(index=0, edited=False):
    """Only change the text of the first paragraph in the edited variant."""
    if not 0 <= index < len(CASES):
        raise IndexError(index)
    features = CASES[index]
    parts = {'_rels/.rels': relationships([('officeDocument', 'word/document.xml')])}
    types = {'word/document.xml': 'document.main+xml'}
    links = []
    body = [paragraph('Paragraphe modifié' if edited else 'Paragraphe témoin')]
    section = ''

    def attach(kind, path, data):
        links.append((kind, path))
        parts['word/' + path] = data
        if kind != 'image':
            types['word/' + path] = kind + '+xml'

    if 'h' in features:
        attach('header', 'header1.xml', f'<w:hdr xmlns:w="{W}">{paragraph("En-tête")}</w:hdr>')
        section = '<w:headerReference w:type="default" r:id="rheader"/>'
    if 't' in features:
        body.append(table())
    if 'i' in features:
        attach('image', 'media/image1.png', png())
        body.append(floating_image())
    if 'l' in features:
        attach('numbering', 'numbering.xml', numbering())
        for level, label in [(0, 'Partie'), (1, 'Détail'), (0, 'Suite')]:
            body.append(f'<w:p><w:pPr><w:numPr><w:ilvl w:val="{level}"/><w:numId w:val="1"/>'
                        f'</w:numPr></w:pPr><w:r><w:t>{label}</w:t></w:r></w:p>')
    if 'n' in features:
        attach('footnotes', 'footnotes.xml',
               f'<w:footnotes xmlns:w="{W}"><w:footnote w:id="1"><w:p><w:r><w:footnoteRef/>'
               '<w:t>Note de test</w:t></w:r></w:p></w:footnote></w:footnotes>')
        body.append('<w:p><w:r><w:t>Renvoi</w:t><w:footnoteReference w:id="1"/></w:r></w:p>')
    if 's' in features:
        body.append(f'<w:p><w:pPr><w:sectPr>{section}<w:pgSz w:w="11906" w:h="16838"/>'
                    '</w:sectPr></w:pPr></w:p>')
        body.append(paragraph('Section paysage'))
        section += '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>'
    if 'r' in features:
        body.append('<w:p><w:del w:id="10" w:author="Test"><w:r><w:delText>Avant</w:delText>'
                    '</w:r></w:del><w:ins w:id="11" w:author="Test"><w:r><w:t>Après</w:t>'
                    '</w:r></w:ins></w:p>')
    if 'c' in features:
        attach('comments', 'comments.xml',
               f'<w:comments xmlns:w="{W}"><w:comment w:id="3" w:author="Test">'
               f'{paragraph("À revoir")}</w:comment></w:comments>')
        body.append('<w:p><w:commentRangeStart w:id="3"/><w:r><w:t>Passage</w:t></w:r>'
                    '<w:commentRangeEnd w:id="3"/><w:r><w:commentReference w:id="3"/></w:r></w:p>')
    parts['word/document.xml'] = (f'<w:document xmlns:w="{W}" xmlns:r="{R}"><w:body>'
                                  f'{"".join(body)}<w:sectPr>{section}</w:sectPr></w:body></w:document>')
    if links:
        parts['word/_rels/document.xml.rels'] = relationships(links)
    defaults = ('<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                '<Default Extension="xml" ContentType="application/xml"/>')
    if 'i' in features:
        defaults += '<Default Extension="png" ContentType="image/png"/>'
    overrides = ''.join(f'<Override PartName="/{path}" ContentType="{MIME}{kind}"/>'
                        for path, kind in types.items())
    parts['[Content_Types].xml'] = (f'<Types xmlns="{BASE}package/2006/content-types">'
                                    f'{defaults}{overrides}</Types>')
    stream = BytesIO()
    with ZipFile(stream, 'w') as archive:
        for path, content in sorted(parts.items()):
            info = ZipInfo(path, (2020, 1, 1, 0, 0, 0))
            info.create_system = 3
            archive.writestr(info, content, compress_type=ZIP_DEFLATED)
    return stream.getvalue()


def corpus():
    for index, features in enumerate(CASES):
        name = '-'.join(FEATURES[code] for code in features) or 'simple'
        yield f'{index:02d}-{name}.docx', fixture(index)
