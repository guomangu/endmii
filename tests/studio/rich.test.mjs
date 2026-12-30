import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRich,parseRich,stringifyRich,exportHtml,removeBlock} from './rich.js'

function sample(){
  const doc=createRich('Plan : "été" 🌻')
  doc.blocks.push(
    {id:'h1',type:'heading',text:'Résumé'},
    {id:'p1',type:'paragraph',text:'Une ligne\r\nUne autre'},
    {id:'l1',type:'list',items:['a','b']},
    {id:'t1',type:'table',rows:[['a','b'],['c','d']]}
  )
  doc.comments.push({id:'c1',blockId:'p1',text:'Discussion privée'})
  return doc
}

test('Révisions indépendantes et commentaires déplacés puis détachés',()=>{
  const doc=sample(), revision=stringifyRich(doc)
  doc.blocks.reverse()
  doc.blocks[2].text='Réécriture'
  assert.equal(parseRich(stringifyRich(doc)).comments[0].blockId,'p1')
  removeBlock(doc,'p1')
  assert.deepEqual(parseRich(stringifyRich(doc)).comments,[{id:'c1',blockId:null,text:'Discussion privée'}])
  assert.deepEqual(parseRich(revision),sample())
  assert.equal(stringifyRich(parseRich(revision)),revision)
  assert.throws(()=>removeBlock(doc,'p1'))
})

test('Export autonome sans contenu actif, références ni commentaires privés',()=>{
  const doc=sample()
  doc.title='</title><script>alert(1)</script>'
  doc.blocks[0].text='<a href="https://example.invalid">A & B</a>'
  doc.blocks[2].items[1]='<img src=x>'
  doc.blocks[3].rows[1][0]='</td><iframe>'
  const html=exportHtml(doc)
  assert.doesNotMatch(html,/<(?:script|img|iframe|a )|Discussion privée|blockId|p1/i)
  assert.match(html,/&lt;script&gt;/)
  assert.match(html,/A &amp; B/)
  assert.match(html,/<p>Une ligne<br>Une autre<\/p>/)
  assert.match(html,/<li>&lt;img src=x&gt;<\/li>/)
  assert.match(html,/<td>&lt;\/td&gt;&lt;iframe&gt;<\/td>/)
  assert.match(html,/default-src 'none'/)
})

test('Refus des versions, champs, identifiants et structures ambigus',()=>{
  for(const corrupt of [
    d=>d.v=3,
    d=>d.html='',
    d=>d.blocks[1].type='html',
    d=>d.blocks[0].style='',
    d=>d.blocks[1].id='h1',
    d=>d.blocks[0].id='../x',
    d=>d.blocks[2].items=[],
    d=>d.blocks[3].rows[0].pop(),
    d=>d.comments[0].blockId='absent',
    d=>d.comments.push(d.comments[0]),
    d=>d.comments[0].text='\ud800',
    d=>d.blocks[0].text={toString:'x'}
  ]){
    const doc=sample()
    corrupt(doc)
    assert.throws(()=>stringifyRich(doc))
    assert.throws(()=>parseRich(JSON.stringify(doc)))
    assert.throws(()=>exportHtml(doc))
  }
  const revision=stringifyRich(sample())
  assert.throws(()=>parseRich(revision.replace('"v":1','"\\u0076":2,"v":1')))
  assert.throws(()=>parseRich(revision.replace('"v":1','"__proto__":null,"v":1')))
})

test('Quotas du schéma et taille cumulée en octets UTF-8',()=>{
  assert.throws(()=>createRich('x'.repeat(513)))
  const doc=createRich()
  const block=(i,text)=>({id:'p'+i,type:'paragraph',text})
  doc.blocks=Array.from({length:1025},(_,i)=>block(i,''))
  assert.throws(()=>stringifyRich(doc))
  doc.blocks=Array.from({length:16},(_,i)=>block(i,'é'.repeat(65536)))
  const source=JSON.stringify(doc)
  assert.ok(source.length<2097152 && Buffer.byteLength(source)>2097152)
  assert.throws(()=>stringifyRich(doc))
  assert.throws(()=>parseRich(source))
  doc.blocks.pop()
  assert.deepEqual(parseRich(stringifyRich(doc)),doc)
})
