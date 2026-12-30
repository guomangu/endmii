import test from 'node:test'
import assert from 'node:assert/strict'
import {decodeText} from '../portable/documents/text.js'

const bytes = value => new TextEncoder().encode(value)

test('TXT et Markdown sans normalisation Unicode ni perte de fin de ligne',()=>{
  for (const value of ['', '\uFEFF', '\uFEFF\uFEFFtitre', '😀\ré\r\nÉ\n', '# titre\r\ntexte']) {
    const input = bytes(value)
    const doc = decodeText(input)
    assert.deepEqual(doc.encode(doc.text),input)
  }
  const doc = decodeText(bytes('\uFEFFa\r\nb\nc\r'))
  assert.equal(doc.text,'a\nb\nc\n')
  assert.deepEqual(doc.encode('a\nbb\nc\n'),bytes('\uFEFFa\r\nbb\nc\r'))
  assert.deepEqual(doc.encode('a\nx\nb\nc\n'),bytes('\uFEFFa\r\nx\r\nb\nc\r'))
})

test('Plafond en octets avant et après édition et refus du texte invalide',()=>{
  const max = 2 * 1024 * 1024
  const doc = decodeText(bytes('x'.repeat(max)))
  assert.equal(doc.encode(doc.text).length,max)
  assert.throws(()=>doc.encode('é'.repeat(max/2+1)))
  assert.throws(()=>doc.encode('\udc00'))
  assert.throws(()=>decodeText(new Uint8Array(max+1)))
  assert.throws(()=>decodeText(Uint8Array.of(0xff)))
  assert.throws(()=>decodeText(bytes('a\0b')))
})
