import test from 'node:test'
import assert from 'node:assert/strict'
import {artwork,forgetArtwork} from '../artwork.js'
import {artworkStore} from '../artwork-cache.js'

const song={id:'song',name:'titre.mp3',size:2**40,parent:'album'}
const cover={id:'cover',name:'Cover.JPG',parent:'album',size:400}
function fixture(access='owner'){
  const controller=new AbortController(),reads=[]
  const session={access,revision:1,signal:controller.signal,
    entries:[{...cover,id:'private',parent:'private'},{...cover,id:'folder',name:'folder.jpg'},cover,song],
    async *chunks(id,index,{signal,mediaRange}){
      signal.throwIfAborted()
      assert.equal(index,0)
      assert.ok(mediaRange)
      reads.push(id)
      yield new Uint8Array(64)
      reads.push('overread')
    }}
  return {session,reads,controller}
}

test('Lecture bornée, priorité à cover.jpg, invalidation de révision et arrêt',async()=>{
  const {session,reads,controller}=fixture()
  await artwork(session,song,{cacheOnly:true})
  assert.deepEqual(reads,[])
  assert.equal(await artwork(session,song),null)
  assert.deepEqual(reads,['song','cover'])
  await artwork(session,song)
  assert.equal(reads.length,2)
  session.revision++
  session.entries=[{...cover,size:3*1024**2},song]
  await artwork(session,song)
  assert.deepEqual(reads,['song','cover','song'])
  controller.abort()
  await artwork(session,song)
  assert.equal(reads.length,3)
})

test('Un invité ne cherche pas dans les dossiers privés ni parmi les racines indépendantes',async()=>{
  const {session,reads}=fixture('reader')
  session.entries=[song,{...cover,parent:'private'}]
  await artwork(session,song)
  session.entries=[{...song,parent:''},{...cover,parent:''}]
  await artwork(session,session.entries[0])
  assert.deepEqual(reads,['song','song'])
})

test('Cache chiffré plafonné, isolé et invalidé à l’oubli, sans toucher les reprises',async t=>{
  const before=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const map=new Map([['guuu.upload.v1.test','reprise']])
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    get length(){return map.size},key:i=>[...map.keys()][i],getItem:k=>map.get(k),
    setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)
  }})
  t.after(()=>{if(before) Object.defineProperty(globalThis,'localStorage',before);else delete globalThis.localStorage})
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const profile='a'.repeat(64),signal=new AbortController().signal
  const store=artworkStore(profile,'a',key,signal)
  const value={tags:{title:'exemple privé'},jpeg:null}
  await store.write('track',value)
  assert.equal(JSON.stringify([...map]).includes(value.tags.title),false)
  assert.deepEqual(await store.read('track'),value)
  assert.equal(await artworkStore(profile,'b',key,signal).read('track'),undefined)
  assert.equal(await store.read('other'),undefined)
  for(let i=0;i<66;i++) await store.write(i,value)
  assert.equal(map.size,65)
  const other=artworkStore('b'.repeat(64),'b',key,signal)
  await other.write('track',value)
  forgetArtwork(profile)
  await store.write('late',value)
  assert.equal(map.size,2)
  assert.deepEqual(await other.read('track'),value)
  assert.equal(map.get('guuu.upload.v1.test'),'reprise')
})
