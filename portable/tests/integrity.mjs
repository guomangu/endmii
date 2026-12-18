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
