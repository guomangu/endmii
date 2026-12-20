import test from 'node:test'
import assert from 'node:assert/strict'
import {specialistProjection} from '../catalog-specialists.js'
import {createKnowledge} from '../catalog-knowledge.js'
import {createMemoryIndexBackend} from '../local-index.js'

const id='22222222-3333-4444-5555-666666666666'
const flags={front:true,back:false,count:2}
const release={id,title:'Test',media:[{position:1,tracks:[{position:1,title:'Solo'}]}],
  'cover-art-archive':{...flags,url:'https://example.invalid/art',images:['forbidden']}}
const project=data=>specialistProjection('musicbrainz',data)

test('Only a release detail exposes validated availability after reprojection',()=>{
  const result=project(release)
  assert.deepEqual(result.notices[0].coverArt,flags)
  assert.deepEqual(project(result),result)
  assert.doesNotMatch(JSON.stringify(result),/forbidden|https:|images/)
  assert.equal(project({releases:[release]}).notices[0].coverArt,undefined)
  const none={front:false,back:false,count:0}
  assert.deepEqual(project({...release,'cover-art-archive':none}).notices[0].coverArt,none)
  for(const patch of [{count:0},{front:1},{back:'false'},{count:-1},{count:1.2},{count:'2'},{count:Infinity}]){
    const coverArt={...flags,...patch}
    const item=project({...release,'cover-art-archive':coverArt}).notices[0]
    assert.equal(item.coverArt,undefined)
    assert.deepEqual(item.tracks,['1.1 · Solo'])
    assert.equal(project({notices:[{...item,coverArt}]}).notices[0].coverArt,undefined)
  }
})

test('Encrypted local replay and owner sync retain only availability, never contact iTunes or CAA',async()=>{
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const records=new Map()
  const remote={list:folder=>[...records.keys()].filter(k=>k.startsWith(folder)),
    get:k=>records.get(k),put:(k,v)=>records.set(k,v)}
  const open=db=>createKnowledge({access:'owner',signal:new AbortController().signal},key,
    {profileId:'a',prefix:'test',origin:'localhost'},db,remote)
  const db=createMemoryIndexBackend(), first=await open(db)
  const request={provider:'musicbrainz',operation:'details',scope:'a',allowed:()=>true,
    url:'https://musicbrainz.org/ws/2/release/'+id+'?inc=recordings&fmt=json'}
  const expected=project(release)
  assert.deepEqual(await (await first.resolve(request,()=>Response.json(release))).json(),expected)
  first.close()
  const reopened=await open(db), other=await open(createMemoryIndexBackend())
  const deny=()=>assert.fail('unexpected external request')
  assert.deepEqual(await (await reopened.resolve(request,deny)).json(),expected)
  assert.equal((await reopened.sync()).exported,1)
  assert.equal((await other.sync()).imported,1)
  assert.deepEqual(await (await other.resolve(request,deny)).json(),expected)
  for(const [provider,url] of [['itunes','https://itunes.apple.com/search'],['caa','https://coverartarchive.org/release/'+id],
    ['coverartarchive','https://coverartarchive.org/release/'+id],['musicbrainz','https://coverartarchive.org/release/'+id]]){
    await assert.rejects(other.resolve({...request,provider,url},deny),{code:'invalid'})
  }
  reopened.close()
  other.close()
})
