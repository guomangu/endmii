import {test} from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../engine.js'
import {S3} from '../s3.js'
import {randomId,sha256} from '../crypto.js'

for(const version of [1,2]) test('Deux clients et publication interrompue v'+version,async t=>{
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:randomId()}
  const password=randomId(),objects=new Map(),sessions=[]
  let interrupted=false,offline=false
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit,onPage)=>{
    if(offline) throw new TypeError('offline')
    const paths=[...objects.keys()].filter(k=>k.startsWith(prefix)).sort()
    if(onPage){
      const sizes=paths.map(k=>objects.get(k).length)
      const etags=await Promise.all(paths.map(k=>sha256(objects.get(k))))
      onPage(paths.length,paths,sizes,etags)
    }
    return paths
  })
  t.mock.method(S3.prototype,'get',async path=>objects.get(path)?.slice())
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    if(interrupted && path.includes('/heads/')) throw Error('interruption')
    if(objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    objects.set(path,bytes.slice())
  })
  t.after(()=>{
    for(const session of sessions) session.lock()
    delete S3.prototype.syntheticUniformIndex
  })
  async function connect(options){
    const session=await open(config,password,{version,...options})
    sessions.push(session)
    return session
  }
  const a=await connect({create:true,onRecovery:(_,reference)=>{config.reference=reference;return true}})
  // Simulate a writer that knows only the journal and never publishes an index.
  const b=await connect({skipIndex:true})
  const names=[]
  for(let n=0;n<10;n++){
    await Promise.all([a.mkdir('','A'+n),b.mkdir('','B'+n)])
    names.push('A'+n,'B'+n)
  }
  const count=path=>[...objects.keys()].filter(k=>k.includes(path)).length
  Object.defineProperty(S3.prototype,'syntheticUniformIndex',{value:true,configurable:true})
  await a.refresh()
  await a.buildJournalIndex()
  const parts=count('/parts/')
  assert.equal(count('/heads/'),1)
  await b.mkdir('','delta')
  names.push('delta')
  const sync=a.refreshCatalogIndex()
  assert.equal(sync,a.refreshCatalogIndex())
  const snapshot=await sync
  assert.ok(snapshot.at>0 && !snapshot.partial)
  assert.ok([...a.catalogEntries()].some(entry=>entry.name==='delta'))
  offline=true
  assert.deepEqual(await a.refreshCatalogIndex(),{partial:true,at:snapshot.at})
  offline=false
  assert.equal((await a.refreshCatalogIndex()).partial,false)
  interrupted=true
  await assert.rejects(a.buildJournalIndex(),/interruption/)
  interrupted=false
  assert.ok(count('/parts/')>parts)
  assert.equal(count('/heads/'),1)
  a.lock()
  b.lock()
  const c=await connect()
  assert.equal(c.indexedEvents,20)
  assert.deepEqual(c.entries.map(x=>x.name).sort(),names.sort())
  await c.buildJournalIndex()
  assert.equal(count('/heads/'),2)
  const full=await connect({skipIndex:true})
  const indexed=await connect()
  assert.equal(indexed.indexedEvents,21)
  assert.equal(full.indexedEvents,0)
  assert.equal(count('journal/'),21)
  assert.equal(indexed.revision,21)
  assert.equal(new Set(indexed.entries.map(e=>e.id)).size,21)
  assert.equal(indexed.access,full.access)
  assert.deepEqual(indexed.trash,full.trash)
  assert.deepEqual(indexed.view(),full.view())
})
