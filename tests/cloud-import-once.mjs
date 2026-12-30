import test from 'node:test'
import assert from 'node:assert/strict'
import {openDocuments} from '../portable/documents/documents.js'
import {randomId} from '../portable/crypto.js'

const encode = text=>new TextEncoder().encode(text)
const source = ()=>({name:'Privé.md',format:'md',revision:randomId(),bytes:encode('Copie privée')})
async function fixture(){
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const rows=new Map()
  const store={
    simulated:true,qualified:true,
    async get(path){return structuredClone(rows.get(path)??null)},
    async list(prefix){return {keys:[...rows.keys()].filter(path=>path.startsWith(prefix)),next:null}},
    async put(path,bytes,condition){
      await store.before?.(path)
      if(condition.create?rows.has(path):!condition.match || condition.match!==rows.get(path)?.etag)
        throw Object.assign(Error('Précondition refusée'),{status:412})
      rows.set(path,{bytes:bytes.slice(),etag:randomId()})
      await store.after?.(path)
    }
  }
  return {rows,store,open:(space='atelier')=>openDocuments({key,space,store})}
}

test('Création simultanée et rejeu après modification ou suppression',async()=>{
  const {open,rows}=await fixture(),file=source()
  const results=await Promise.all([open(),open(),open()].map(d=>d.importOnce(file)))
  assert.deepEqual(results.map(r=>r.status).sort(),['duplicate','duplicate','published'])
  const {id}=results[0],docs=open()
  assert(results.every(r=>r.id===id))
  const {revision}=await docs.read(id)
  assert.equal(new Set([id,revision,file.revision]).size,3)
  assert.equal(rows.size,3)
  assert.deepEqual(await docs.unpublished(id),[])
  const edit=await docs.update(id,revision,{bytes:encode('Nouvelle version')})
  assert.deepEqual(await docs.importOnce(file),{id,status:'duplicate'})
  assert.equal((await docs.read(id)).revision,edit.revision)
  await docs.remove(id,edit.revision)
  await assert.rejects(docs.importOnce(file),/supprimé/)
  assert.equal((await docs.read(id)).deleted,true)
  assert.deepEqual(await docs.unpublished(id),[])
})

test('Reprise sur bloc orphelin puis manifeste orphelin, accusé perdu',async()=>{
  const {open,store,rows}=await fixture(),file=source()
  for(const [suffix,count] of [['/revisions/',1],['/head',2]]){
    store.before=path=>{if(path.includes(suffix))throw Error('interruption')}
    await assert.rejects(open().importOnce(file),/interruption/)
    assert.equal(rows.size,count)
    await assert.rejects(open().importOnce({...file,bytes:encode('Autre texte')}))
    await assert.rejects(open().importOnce({...file,bytes:new Uint8Array()}))
    assert.equal((await open().list()).length,0)
  }
  store.before=null
  store.after=()=>{throw Error('accusé perdu')}
  const {id,status}=await open().importOnce(file)
  assert.equal(status,'published')
  assert.deepEqual(await open().importOnce(file),{id,status:'duplicate'})
  assert.deepEqual(await open().exportBytes(id),file.bytes)
  assert.equal(rows.size,3)
})

test('Collision de contenu, isolation des espaces et des sources, verrouillage',async()=>{
  const {open,rows,store}=await fixture(),file=source(),docs=open()
  const {id}=await docs.importOnce(file)
  for(const patch of [{bytes:encode('Autre')},{name:'Autre.md'},{format:'txt'},{revision:'court'}])
    await assert.rejects(docs.importOnce({...file,...patch}))
  assert.equal(rows.size,3)
  assert.notEqual((await open('ailleurs').importOnce(file)).id,id)
  assert.notEqual((await docs.importOnce({...file,revision:randomId()})).id,id)
  for(const [path,{bytes}] of rows){
    assert(!path.includes(file.revision))
    assert(!Buffer.from(bytes).includes(file.bytes))
  }
  store.after=()=>docs.lock()
  await assert.rejects(docs.importOnce(source()),/verrouillés/)
  await assert.rejects(docs.importOnce(file),/verrouillés/)
  assert.equal((await open().list()).length,2)
})

test('Copie riche interrompue, reprises concurrentes et rejeu après édition',async()=>{
  const {open,store,rows}=await fixture()
  const data=text=>encode(JSON.stringify({v:1,title:'Essai',blocks:[{id:'p',type:'paragraph',text}],comments:[]}))
  const file={name:'Copie équipe.guuu.json',format:'rich',revision:randomId(),bytes:data('Original')}
  await assert.rejects(open().importOnce({...file,bytes:encode('{}')}))
  assert.equal(rows.size,0)
  store.before=path=>{if(path.endsWith('/head')) throw Error('interruption')}
  await assert.rejects(open().importOnce(file),/interruption/)
  assert.deepEqual(await open().list(),[])
  store.before=null
  const pair=await Promise.all([open().importOnce(file),open().importOnce(file)])
  assert.deepEqual(pair.map(r=>r.status).sort(),['duplicate','published'])
  const {id}=pair[0],docs=open(),{revision}=await docs.read(id)
  const bytes=data('Suite personnelle')
  await docs.update(id,revision,{bytes})
  assert.deepEqual(await docs.importOnce(file),{id,status:'duplicate'})
  assert.deepEqual(await docs.exportBytes(id),bytes)
  assert.notEqual((await open('autre').importOnce(file)).id,id)
})
