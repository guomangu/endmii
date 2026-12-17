import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchesSearch,normalizeSearch,compareEntries} from '../sort.js'
import {thumbnailQueue} from '../thumbs.js'

for(const count of [1000,10000,50000]) test('Recherche · '+count,t=>{
  const data=Array.from({length:count},(_,i)=>({id:String(i),name:'Été '+(i%500),tags:[i%7?'mer':'forêt'],modified:i}))
  const compare=compareEntries('name-asc',new Map())
  const ordered=items=>items.sort(compare).map(e=>e.id)
  const queries=['ete 49','forêt','été 499 mer','sans résultat'].map(normalizeSearch)
  const start=performance.now()
  const expected=queries.map(q=>ordered(structuredClone(data).filter(e=>normalizeSearch([e.name,...e.tags].join(' ')).includes(q))))
  const middle=performance.now()
  const actual=queries.map(q=>ordered(structuredClone(data.filter(e=>matchesSearch(e,q)))))
  const end=performance.now()
  assert.deepEqual(actual,expected)
  t.diagnostic('4 recherches, clone intégral / ciblé (ms) '+Math.round(middle-start)+' / '+Math.round(end-middle))
})

test('JPEG · concurrence, dédoublonnage, disparition, échec et verrouillage',async()=>{
  const controller=new AbortController()
  let calls=0,running=0,max=0
  const queue=thumbnailQueue({signal:controller.signal,get locked(){return controller.signal.aborted},
    async thumbnail(id){
      calls++
      max=Math.max(max,++running)
      await new Promise(resolve=>setImmediate(resolve))
      running--
      if(id===42) throw Error()
      return new Blob([String(id)])
    }})
  const get=id=>queue(id,()=>true)
  const list=Array.from({length:8},(_,id)=>get(id))
  assert.equal(get(2),list[2])
  const stale=queue(10,()=>false)
  await Promise.all(list)
  assert.equal(await stale,null)
  assert.equal(await get(2),await list[2])
  assert.equal(calls,8)
  assert.equal(max,4)
  assert.equal(await get(42),null)
  const pending=get(20)
  controller.abort()
  assert.equal(await pending,null)
  assert.equal(await get(2),null)
})

test('JPEG · abandon immédiat de la file au changement de page et éviction',async()=>{
  let calls=0
  const queue=thumbnailQueue({async thumbnail(){
    calls++
    return new Blob([new Uint8Array(128*1024)])
  }},1)
  const get=id=>queue(id,()=>true)
  const first=get(0)
  const stale=get(1)
  queue.cancelQueued()
  assert.equal(await stale,null)
  await first
  assert.equal(calls,1)
  for(let id=1;id<=32;id++) await get(id)
  await get(0)
  assert.equal(calls,34)
})
