import test from 'node:test'
import assert from 'node:assert/strict'
import {checkSample} from '../integrity.js'
import {artworkStore} from '../artwork-cache.js'

function fixture(){
  const controller=new AbortController(),reads=[]
  const session={access:'owner',signal:controller.signal,
    sampleEntries:()=>Array.from({length:12},(_,i)=>({id:String(i),size:5})),
    async *chunks(id,index,{signal,mediaRange}){
      assert.ok(mediaRange)
      signal.throwIfAborted()
      assert.equal(index,0)
      reads.push(id)
      yield new Uint8Array(5)
      assert.fail('Deuxième bloc interdit')
    }}
  return {session,controller,reads}
}

test('Échantillon borné et annulation avant la lecture suivante',async()=>{
  const {session,controller,reads}=fixture()
  assert.deepEqual(await checkSample(session),{checked:8,total:8,bytes:40,skipped:''})
  assert.equal(reads.length,8)
  const cancel=new AbortController()
  await assert.rejects(checkSample(session,{signal:cancel.signal,report:()=>cancel.abort()}),{name:'AbortError'})
  await assert.rejects(checkSample(session,{report:()=>controller.abort()}),{name:'AbortError'})
  await assert.rejects(checkSample(session),{name:'AbortError'})
  assert.equal(reads.length,8)
})

test('Un travail à la fois, interruption pour lecture active et erreur de bloc',async t=>{
  const page=new EventTarget()
  page.querySelector=()=>null
  page.querySelectorAll=()=>[]
  globalThis.document=page
  t.after(()=>delete globalThis.document)
  const {session,reads}=fixture()
  const pending=checkSample(session)
  assert.match((await checkSample(session)).skipped,/déjà/)
  page.dispatchEvent(new Event('play'))
  assert.match((await pending).skipped,/priorité/)
  assert.equal(reads.length,0)
  page.querySelectorAll=()=>[{paused:false,ended:false}]
  assert.match((await checkSample(session)).skipped,/priorité/)
  page.querySelectorAll=()=>[]
  session.chunks=async function*(){yield new Uint8Array(1)}
  await assert.rejects(checkSample(session),/incomplet/)
})

test('Espace épuisé, éviction limitée aux pochettes',async t=>{
  const cache=new Map([['guuu.upload.v1.abc','en attente'],['guuu:links:v1:abc','partage']])
  let usage=0
  globalThis.localStorage={get length(){return cache.size},key:i=>[...cache.keys()][i],
    getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v),removeItem:k=>cache.delete(k)}
  Object.defineProperty(navigator,'storage',{configurable:true,value:{estimate:async()=>({quota:1000000,usage})}})
  t.after(()=>{delete globalThis.localStorage;delete navigator.storage})
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const store=artworkStore('a'.repeat(64),'abc',key,new AbortController().signal)
  await store.write('one',{title:'test'})
  assert.equal(cache.size,3)
  usage=1000000
  await store.write('two',{title:'test'})
  assert.deepEqual([...cache.values()],['en attente','partage'])
})

test('AUTO-06 • rotation isolée, neuvième fichier altéré et aucune réparation',async t=>{
  const {open}=await import('../engine.js')
  const {S3}=await import('../s3.js')
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',
    username:'demo',accessKey:'demo',secretKey:'demo'}
  const password='mot de passe synthétique'
  const objects=new Map(),reads=[]
  let writes=0
  t.mock.method(globalThis,'fetch',()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async prefix=>[...objects.keys()].filter(k=>k.startsWith(prefix)))
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    writes++
    if(objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    objects.set(path,bytes.slice())
  })
  t.mock.method(S3.prototype,'get',async path=>{
    if(path.startsWith('data/')) reads.push(path)
    return objects.get(path)?.slice()
  })
  const owner=await open(config,password,{create:true})
  t.after(()=>owner.lock())
  const folder=await owner.mkdir('','dossier')
  await owner.upload(folder,[new File([],'vide'),...Array.from({length:9},(_,i)=>new File(['x'],i+'.bin'))])
  const other=await open(config,password)
  t.after(()=>other.lock())
  const paths=owner.entries.filter(e=>!e.folder && e.size).map(e=>'data/'+e.id+'/0')
  assert.equal(paths.length,9)
  const before=structuredClone(owner.entries)
  objects.get(paths[8])[10]^=1
  const original=structuredClone(objects)
  reads.length=writes=0
  for(const session of [owner,other]){
    assert.equal((await checkSample(session)).checked,8)
    assert.deepEqual(reads.splice(0),paths.slice(0,8))
  }
  await assert.rejects(checkSample(owner),{name:'OperationError'})
  assert.deepEqual(reads,[paths[8]])
  assert.equal(writes,0)
  assert.deepEqual(objects,original)
  assert.deepEqual(owner.entries,before)
  owner.lock()
  assert.throws(()=>owner.sampleEntries())
})
