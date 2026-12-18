import test from 'node:test'
import assert from 'node:assert/strict'
import {artwork,forgetArtwork,purgeArtwork} from '../artwork.js'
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
  const session={access:'owner',artworkCache:store,signal}
  assert.equal(purgeArtwork({...session,locked:true}),false)
  assert.equal(purgeArtwork({...session,access:'guest'}),false)
  const late=store.write('late',value)
  assert.equal(purgeArtwork(session),true)
  await late
  assert.equal(map.size,2)
  await store.write('track',value)
  const slot=[...map.keys()].find(k=>k.startsWith('guuu:art:v1:'+profile))
  map.set(slot,'9999999999999999.corrupt')
  assert.equal(await store.read('track'),undefined)
  await store.write('track',value)
  assert.deepEqual(await store.read('track'),value)
  const stale=artworkStore(profile,'a',key,signal)
  const pendingRead=store.read('track')
  const pendingWrite=store.write('late',value)
  const remove=localStorage.removeItem
  const denied=()=>{throw new Error('lecture seule')}
  localStorage.removeItem=denied
  assert.equal(purgeArtwork(session),false)
  assert.equal(await store.read('track'),undefined)
  localStorage.removeItem=remove
  assert.equal(await pendingRead,undefined)
  await pendingWrite
  assert.equal(await stale.read('track'),undefined)
  assert.equal(await artworkStore(profile,'a',key,signal).read('track'),undefined)
  await store.write('blocked',value)
  assert.equal(map.size,3)
  assert.equal(purgeArtwork(session),true)
  assert.equal(map.size,2)
  // A retry can finish before an old hash or encryption promise settles.
  localStorage.setItem(slot,'1.corrupt')
  const delayed=store.write('superseded',value)
  localStorage.removeItem=denied
  assert.equal(purgeArtwork(session),false)
  localStorage.removeItem=remove
  assert.equal(purgeArtwork(session),true)
  await delayed
  await stale.write('stale',value)
  assert.equal(map.size,2)
  await store.write('track',value)
  assert.deepEqual(await store.read('track'),value)
  forgetArtwork(profile)
  assert.equal(purgeArtwork(session),false)
  await store.write('late',value)
  assert.equal(map.size,2)
  assert.deepEqual(await other.read('track'),value)
  assert.equal(map.get('guuu.upload.v1.test'),'reprise')
})

test('M4A • un seul saut vers le dernier bloc S3 et tranches locales bornées',async()=>{
  const part=4*1024**2
  const box=(type,body)=>{
    const head=Buffer.alloc(8)
    head.writeUInt32BE(8+body.length)
    head.write(type,4,'latin1')
    return Buffer.concat([head,body])
  }
  const tail=box('moov',box('ilst',box('©nam',box('data',Buffer.concat([Buffer.alloc(8),Buffer.from('Long')])))))
  const first=Buffer.alloc(part)
  first.writeUInt32BE(8)
  first.write('ftyp',4)
  first.writeUInt32BE(100*part-8,8)
  first.write('mdat',12)
  const {session}=fixture()
  const entry={...song,size:100*part+tail.length}
  session.entries=[entry]
  const calls=[]
  session.chunks=async function*(id,index,control){
    calls.push([id,index,control.mediaRange])
    yield index===0?first:tail
  }
  let tags
  const onTags=value=>{tags=value}
  await artwork(session,entry,{onTags})
  assert.equal(tags.title,'Long')
  assert.deepEqual(calls,[[entry.id,0,true],[entry.id,100,true]])
  session.revision++
  first.writeUInt32BE(part-8,8)
  const file=new Blob([first,tail])
  const ranges=[]
  file.slice=(start,end)=>{
    ranges.push([start,end])
    return Blob.prototype.slice.call(file,start,end)
  }
  await artwork(session,{...entry,size:file.size},{file,onTags})
  assert.equal(tags.title,'Long')
  assert.deepEqual(ranges,[[0,8],[8,16],[part,part+8],[part+8,file.size]])
  assert.equal(calls.length,2)
})
