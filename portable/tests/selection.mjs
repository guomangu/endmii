import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {expandQueue,filterQueue} from '../play-queue.js'
import {ClipboardError,planPaste,projectMoves} from '../clipboard.js'
import {exportZip} from '../zip-export.js'

const data=[
  {id:'root',name:'Été',parent:'',folder:true},
  {id:'nested',name:'Album',parent:'root',folder:true},
  {id:'song',name:'air.MP3',parent:'nested',size:4},
  {id:'other',name:'brut.bin',parent:'root',size:0},
  {id:'photo',name:'ciel.png',parent:'root',size:4},
  {id:'text',name:'note.txt',parent:'',size:4},
  {id:'video',name:'film.mp4',parent:'',size:4}
]
const selection=[data[5],data[0],data[1],data[2],data[6]]
const ids=items=>items.map(item=>item.id)

test('File mixte, ordre, filtres, dédoublonnage et hiérarchie bornée',()=>{
  const {entries,skipped}=expandQueue(data,selection)
  assert.deepEqual(ids(entries),['text','song','photo','video'])
  assert.equal(skipped,1)
  for(const [label,id] of Object.entries({Musique:'song',Images:'photo',Documents:'text',Vidéos:'video'}))
    assert.deepEqual(ids(filterQueue(entries,label)),[id])
  assert.deepEqual(filterQueue(entries,'absent'),[])
  assert.throws(()=>expandQueue(data,[{id:'absent'}]))
  assert.throws(()=>expandQueue([...data,data[1]],selection))
  const cycle=[{...data[0],parent:'nested'},data[1]]
  assert.throws(()=>expandQueue(cycle,cycle))
  const deep=Array.from({length:65},(_,i)=>({id:String(i),parent:i?String(i-1):'',folder:true}))
  assert.throws(()=>expandQueue(deep,[deep[0]]))
})

test('ZIP UTF-8 lisible, arborescence et CRC, fichier vide, progression et annulation',async()=>{
  const session={view:()=>({entries:data}),async *chunks(id){
    if(id!=='other') yield new Uint8Array([0,1,2,255])
  }}
  const progress=[]
  const blob=await exportZip(session,selection,{progress:(done,total)=>progress.push([done,total])})
  assert.equal(blob.type,'application/zip')
  assert.deepEqual(progress.at(-1),[16,16])
  execFileSync('python3',['-c',`
import io,sys,zipfile
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
    assert archive.testzip() is None
    assert set(archive.namelist()) == {'Été/','Été/Album/','Été/Album/air.MP3','Été/brut.bin','Été/ciel.png','note.txt','film.mp4'}
    assert len(archive.namelist()) == 7
    assert archive.read('Été/brut.bin') == b''
    assert archive.read('Été/Album/air.MP3') == bytes([0,1,2,255])
  `],{input:Buffer.from(await blob.arrayBuffer())})
  const stop=new AbortController()
  await assert.rejects(exportZip(session,selection,{
    signal:stop.signal,progress(done){if(done) stop.abort()}
  }),{name:'AbortError'})
})

test('Refus avant lecture des archives trop grandes et noms incompatibles',async()=>{
  const item=data[5]
  for(const [code,entries] of [
    ['limit',[{...item,size:128*1024**2}]],
    ['limit',Array.from({length:10001},(_,i)=>({...item,id:String(i),name:i+'.txt'}))],
    ['invalid',[{...item,name:'../notes'}]],
    ['exists',[item,{...item,id:'2',name:'NOTE.TXT'}]]
  ]) await assert.rejects(exportZip({view:()=>({entries})},entries),{code})
})

test('Collage : racines imbriquées, collisions normalisées, cycles et profondeur',()=>{
  const copied=planPaste(data,'copy',['song','root','nested','root'],'')
  assert.deepEqual(copied.map(p=>p.entry.id),['root','nested','song','other','photo'])
  assert.equal(copied[0].name,'Été (2)')
  assert.deepEqual(planPaste(data,'move',['root','song'],''),[])
  const collision={id:'copy',name:'NOTE.TXT',parent:'root'}
  assert.equal(planPaste([...data,collision],'copy',['text'],'root')[0].name,'note (2).txt')
  for(const mode of ['copy','move']){
    for(const [ids,destination] of [[['root'],'nested'],[['unknown'],''],[['text'],'absent'],[['text'],'photo']])
      assert.throws(()=>planPaste(data,mode,ids,destination),ClipboardError)
    const deep=Array.from({length:64},(_,i)=>({id:String(i),parent:i?String(i-1):'',folder:true,name:'d'}))
    assert.throws(()=>planPaste([...data,...deep],mode,['text'],'63'),ClipboardError)
  }
})

test('Déplacements concurrents : dernier choix valide, parent avant enfants, aucun cycle',()=>{
  const entries=[...data,{id:'dest',name:'Cible',folder:true,parent:''}]
  const result=projectMoves(entries,[
    {id:'root',parent:'dest',name:'Été'},
    {id:'dest',parent:'nested',name:'Cible'},
    {id:'text',parent:'root',name:'note.txt'},
    {id:'text',parent:'nested',name:'air.mp3'},
    {id:'text',parent:'gone',name:'invalide'}
  ])
  const find=id=>result.find(e=>e.id===id)
  assert.equal(find('text').name,'air (2).mp3')
  assert.equal(find('text').parent,'nested')
  assert.equal(find('dest').parent,'')
  assert.equal(find('root').parent,'dest')
  for(const entry of result) if(entry.parent) assert.ok(result.indexOf(find(entry.parent))<result.indexOf(entry))
})
