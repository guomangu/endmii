import {test} from 'node:test'
import assert from 'node:assert/strict'
import {guestSelection} from '../guest-selection.js'

const folder=(id,parent,name)=>({id,parent,name,folder:true,size:0,modified:0})
const file=(id,parent,name,size=1)=>({id,parent,name,size,modified:size,folder:false})
const entries=[
  folder('a','','Café'),folder('b','a','Album'),folder('c','a','Empty'),
  file('1','b','Piste 10.mp3'),file('2','b','Piste 2.mp3',3),file('3','b','PISTE 2.mp3',2),
  file('4','a','Note.pdf'),file('5','','Film.mkv'),file('6','','Photo.jpg'),
  folder('d','','Café'),file('7','d','Exclu.txt')
]
function setup(items=entries){
  const controller=new AbortController(),read=[]
  const session={entries:items,signal:controller.signal,async *chunks(id){
    read.push(id)
    yield new Uint8Array(items.find(item=>item.id===id).size)
  }}
  return {view:guestSelection(session),read,controller}
}
const ids=items=>items.map(item=>item.id)

test('dossiers, catégories, filtre, recherche, tri et sélection de tous les résultats',()=>{
  const {view}=setup()
  assert.deepEqual(ids(view.list()),['a','d','5','6'])
  assert.deepEqual(ids(view.list({parent:'a',filter:'Dossiers'})),['b','c'])
  assert.deepEqual(ids(view.list({parent:'a',global:true,filter:'Dossiers'})).sort(),['a','b','c','d'])
  assert.deepEqual(ids(view.breadcrumbs('b')),['a','b'])
  assert.deepEqual(ids(view.list({query:' CAFE '})),['a','d'])
  assert.deepEqual(ids(view.list({section:'Images'})),['6'])
  assert.deepEqual(ids(view.list({section:'Vidéos'})),['5'])
  assert.deepEqual(ids(view.list({section:'Documents'})),['7','4'])
  const visible=view.list({section:'Musique',query:'piste',sort:'size-desc'})
  assert.deepEqual([...view.selectAll(visible)],['2','3','1'])
  assert.deepEqual(ids(view.roots(['1','b','a','a'])),['a'])
  assert.deepEqual(ids(view.files(['1','b','a','a'])),['2','3','4','1'])
  assert.deepEqual(ids(view.playlist(['1','b','a','a'])),['2','3','1'])
})

async function paths(blob){
  const data=Buffer.from(await blob.arrayBuffer()),names=[]
  for(let i=0;data.readUInt32LE(i)===0x04034b50;){
    const len=data.readUInt16LE(i+26)
    names.push(data.toString('utf8',i+30,i+30+len))
    i+=30+len+data.readUInt16LE(i+28)+data.readUInt32LE(i+18)
  }
  return names
}

test('ZIP partiel sans voisin, homonymes, dossier vide, pas de double lecture',async()=>{
  const {view,read}=setup()
  assert.deepEqual(await paths(await view.zip(['c','2','3','2','d'])),[
    'Café/','Café/Album/','Café/Album/Piste 2.mp3','Café/Album/PISTE 2 (2).mp3',
    'Café/Empty/','Café (2)/','Café (2)/Exclu.txt'
  ])
  assert.deepEqual(read,['2','3','7'])
  assert.deepEqual(await paths(await view.zip(['c'])),['Café/','Café/Empty/'])
})

test('arbre incohérent, chemins dangereux et lien fermé refusés',async()=>{
  assert.throws(()=>setup([folder('a','b','X'),folder('b','a','Y')]))
  assert.throws(()=>setup([file('1','missing','X')]))
  assert.throws(()=>setup([entries[0],entries[0]]))
  const {view,controller,read}=setup([file('bad','','../a')])
  await assert.rejects(view.zip(['bad']))
  assert.deepEqual(read,[])
  assert.throws(()=>view.files(['absent']))
  controller.abort()
  assert.throws(()=>view.list())
  await assert.rejects(view.zip(['bad']))
})

test('10 000 éléments, sélection de tous les résultats sans pagination implicite',t=>{
  const items=[folder('root','','Pistes')]
  for(let i=1;i<10000;i++) items.push(file(String(i),'root','Piste '+i+'.mp3'))
  const start=performance.now()
  const {view}=setup(items)
  const visible=view.list({section:'Musique',query:'piste',sort:'name-desc'})
  const selected=view.selectAll(visible)
  assert.equal(selected.size,9999)
  selected.add('root')
  const queue=view.playlist(selected)
  assert.equal(queue.length,9999)
  assert.equal(queue[0].id,'9999')
  assert.equal(queue.at(-1).id,'1')
  t.diagnostic('Index, recherche, sélection et liste de lecture : '+Math.round(performance.now()-start)+' ms')
})
