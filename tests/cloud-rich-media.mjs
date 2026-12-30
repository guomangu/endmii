import test from 'node:test'
import assert from 'node:assert/strict'
import {createRich,encodeRich,decodeRich,parseRich,exportHtml,removeBlock,safeLink} from '../portable/documents/rich.js'

const link={id:'site',type:'link',label:'Notes <privées>',url:'https://example.invalid/?a=1&b=2'}
// One opaque red RGBA pixel.
const image={id:'pixel',type:'image',alt:'" <test>',width:1,height:1,
  data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='}
const rich=(...blocks)=>({...createRich(),v:2,blocks})

test('Liens HTTPS seulement, adresse canonique sans identifiants ni contrôles',()=>{
  assert.equal(safeLink('HTTPS://EXAMPLE.INVALID:443/été'),'https://example.invalid/%C3%A9t%C3%A9')
  for(const value of ['http://example.invalid','//example.invalid','data:text/html,x','javascript:alert(1)',
    'https://user:pass@example.invalid','https://@example.invalid','https:///example.invalid',
    'https://example.invalid/\n','https://example.invalid/%0D','https://example.invalid/\u202e',
    'https://example.invalid/\\evil','https://example.invalid/'+'a'.repeat(2048)])
    assert.throws(()=>safeLink(value))
  for(const patch of [{label:''},{label:'x'.repeat(513)},{url:'https://EXAMPLE.INVALID'},{href:'x'}])
    assert.throws(()=>encodeRich(rich({...link,...patch})))
})

test('V1 inchangé, v2 borné et sans clé ambiguë',()=>{
  const first=createRich('Document ancien')
  assert.equal(first.v,1)
  assert.deepEqual(decodeRich(encodeRich(first)),first)
  for(const block of [image,link]) assert.throws(()=>encodeRich({...first,blocks:[block]}))
  const doc=rich(image,link)
  assert.deepEqual(decodeRich(encodeRich(doc)),doc)
  assert.throws(()=>parseRich(JSON.stringify(doc).replace('"width":1','"width":1,"width":1')))
  for(const patch of [{alt:'  '},{alt:'a'.repeat(513)},{width:2},{height:0},{data:'AAAA'},
    {data:'data:image/png;base64,'+image.data},{data:'A'.repeat(1400000)}])
    assert.throws(()=>encodeRich(rich({...image,...patch})))
  assert.throws(()=>encodeRich(rich(...Array.from({length:9},(_,i)=>({...image,id:String(i)})))))
  assert.throws(()=>parseRich(JSON.stringify(doc).padEnd(2*1024*1024+1)))
})

test('HTML autonome avec PNG, URL inerte, aucun commentaire',()=>{
  const doc=rich(link,image)
  doc.comments.push({id:'c',blockId:'pixel',text:'Discussion confidentielle'})
  const html=exportHtml(doc)
  assert.match(html,/img-src data:/)
  assert.ok(html.includes('src="data:image/png;base64,'+image.data+'"'))
  assert.match(html,/alt="&quot; &lt;test&gt;"/)
  assert.match(html,/Notes &lt;privées&gt;/)
  assert.match(html,/example\.invalid\/\?a=1&amp;b=2/)
  assert.doesNotMatch(html,/href=|<a\b|Discussion confidentielle/)
  removeBlock(doc,'pixel')
  assert.equal(doc.comments[0].blockId,null)
})
