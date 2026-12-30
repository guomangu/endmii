"""Only disposable, locally generated inputs. No office suite or extraction."""
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile

from check import classify, compare
from corpus import corpus, fixture
from preflight import inspect_docx


def rewrite(raw, change=None, extras=()):
    output = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(raw)) as source, zipfile.ZipFile(output, 'w') as target:
        for name in source.namelist():
            data = source.read(name)
            if change:
                data = change(name, data)
            if data is not None:
                target.writestr(name, data)
        for name, data in extras:
            target.writestr(name, data)
    return output.getvalue()


class OfficeTest(unittest.TestCase):
    def test_corpus(self):
        cases = list(corpus())
        self.assertGreaterEqual(len(cases), 30)
        self.assertEqual(len({doc for _, doc in cases}), len(cases))
        features = set()
        for index, (name, original) in enumerate(cases):
            with self.subTest(case=name):
                info = inspect_docx(original)
                for tags in info['elements'].values():
                    features.update(tag.split('}')[-1] for tag in tags)
                self.assertEqual(classify(original), 'docx')
                self.assertEqual(compare(original, original), dict(
                    identical=True, added=0, removed=0, modified=0, elements=0, relationships=0))
                changed = compare(original, fixture(index, edited=True))
                self.assertFalse(changed['identical'])
                self.assertEqual(changed['modified'], 1)
                self.assertEqual(sum(changed[k] for k in ('added','removed','elements','relationships')), 0)
        for tag in ('tbl','anchor','numPr','hdr','footnote','sectPr','ins','comment'):
            self.assertIn(tag, features)

    def test_structural_change(self):
        samples = [doc for _,doc in corpus()]
        differences = [compare(samples[0], other) for other in samples[1:]]
        self.assertTrue(any(row['elements'] for row in differences))
        self.assertTrue(any(row['relationships'] for row in differences))
        self.assertTrue(any(row['added'] or row['removed'] for row in differences))
        for other in samples[1:]:
            if compare(samples[0], other)['removed'] or compare(other, samples[0])['removed']:
                break
        else:
            self.fail('Aucune perte de partie signalée')

    def test_refused_markup_and_relationships(self):
        raw = fixture()
        changes = [
            ('word/document.xml', b'<w:document ', b'<!DOCTYPE w:document><w:document '),
            ('word/document.xml', b'<w:body>', b'<w:body><w:fldSimple/>'),
            ('word/document.xml', b'<w:body>', b'<w:body>'+b'<w:p>'*128+b'</w:p>'*128),
            ('_rels/.rels', b'Target="', b'TargetMode="External" Target="'),
            ('_rels/.rels', b'word/document.xml', b'word/missing.xml'),
            ('[Content_Types].xml', b'document.main+xml', b'document.macroEnabled.main+xml'),
        ]
        for name, old, new in changes:
            with self.subTest(part=name, insertion=new[:20]):
                def substitute(path,data):
                    if path != name:
                        return data
                    self.assertIn(old,data)
                    return data.replace(old,new,1)
                with self.assertRaises(ValueError):
                    inspect_docx(rewrite(raw,substitute))

    def test_refused_packages(self):
        raw = fixture()
        cases = [
            raw[:80],
            rewrite(raw, lambda n,d: None if n=='word/document.xml' else d),
            rewrite(raw, lambda n,d: None if n=='_rels/.rels' else d),
            rewrite(raw, lambda n,d: b'<!DOCTYPE bad><bad/>' if n=='word/document.xml' else d),
            rewrite(raw, lambda n,d: d.replace(b'word/document.xml',b'https://example.invalid/private')
                    if n=='_rels/.rels' else d),
            rewrite(raw, extras=[('../private.xml', b'<r/>')]),
            rewrite(raw, extras=[('word/vbaProject.bin',b'FAKE')]),
            rewrite(raw, extras=[('word/embeddings/fake.bin',b'OLE')]),
            rewrite(raw, extras=[('word/large.xml', b'x'*(8*1024*1024+1))]),
            rewrite(raw, extras=[(f'word/f{i}.xml', b'<r/>') for i in range(513)]),
        ]
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', UserWarning)
            cases.append(rewrite(raw, extras=[('word/document.xml',b'<r/>')]))
        for i, doc in enumerate(cases):
            with self.subTest(case=i):
                with self.assertRaises(ValueError):
                    inspect_docx(doc)

    def test_cli_read_only(self):
        command = [sys.executable,'-B',str(Path(__file__).with_name('check.py'))]
        def invoke(expected,*paths):
            result = subprocess.run([*command,*paths],capture_output=True,timeout=10,check=False)
            self.assertEqual(result.returncode,expected)
            self.assertEqual(result.stderr,b'')
            self.assertNotIn(b'private',result.stdout)
            return json.loads(result.stdout)
        with tempfile.TemporaryDirectory() as directory:
            a = Path(directory,'private.docs')
            b = Path(directory,'edited.docx')
            raw, changed = fixture(), fixture(edited=True)
            a.write_bytes(raw)
            b.write_bytes(changed)
            self.assertEqual(invoke(0,a)['kind'],'docx')
            self.assertTrue(invoke(0,a,a)['identical'])
            self.assertFalse(invoke(1,a,b)['identical'])
            self.assertEqual((a.read_bytes(),b.read_bytes()),(raw,changed))
            link = Path(directory,'link.docx')
            link.symlink_to(a)
            invoke(2,link)
            invoke(2,Path(directory))
            invoke(2,Path(directory,'missing.docx'))
            for kind, data in (
                ('shortcut',b'{"url":"https://docs.google.com/document/d/private/edit"}'),
                ('shortcut',b'https://example.invalid/private'),
                ('text','Texte fictif é'.encode()),
                ('pdf',b'%PDF-1.7\n%%EOF\n'),
                ('ole',bytes.fromhex('d0cf11e0a1b11ae1')+bytes(504)),
                ('unknown',b'\x00\xff\x01')):
                b.write_bytes(data)
                self.assertEqual(invoke(2,b)['kind'],kind)
                self.assertEqual(b.read_bytes(),data)
