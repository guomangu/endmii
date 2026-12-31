// Real loopback relay. Faults are injected only at the private HTTP boundary.
// Keep the authority and every request body out of diagnostics.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {station} from './drive-station.mjs'

export async function recovery(keys,secret,relay){
  const space='s_'+randomBytes(16).toString('hex')
  const label=()=>randomBytes(64).toString('base64')
  const doc=()=>randomBytes(32).toString('hex')
  const {ticket}=JSON.parse(readFileSync(join(keys,'drive-v2.json')))
  const command={action:'change',space,epoch:1,target:'bob',role:'reader',history:true}
  const docs=[doc(),doc()]
  const kit=(id,device)=>join(keys,space,'epoch-2',id,device+'.json')
  let before=false,after=false,previousLogin
  const send=station(keys,secret,relay,async(url,init)=>{
    const data=JSON.parse(init.body)
    if(data.action==='append')previousLogin=data.logins[0].key
    if(data.action!=='change')return fetch(url,init)
    if(!before){
      before=true
      throw Error('Coupure avant écriture')
    }
    const submit=body=>fetch(url,{...init,body:JSON.stringify(body)})
    const reused=structuredClone(data.documents)
    reused[0].logins[0].key=previousLogin
    for(const edit of [{documents:reused},{history:false},{role:'admin'},{owner:'v1'},
      {documents:data.documents.slice(1)},{documents:[data.documents[0],data.documents[0]]},
      {target:'admin'},{epoch:2}]){
      const response=await submit({...data,...edit})
      assert([400,403,409,422].includes(response.status))
      await response.body?.cancel()
    }
    const responses=await Promise.all([submit(data),submit(data)])
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,409])
    await Promise.all(responses.map(r=>r.body?.cancel()))
    after=true
    throw Error('Accusé perdu après validation SQL')
  })
  await send(ticket,{action:'create',members:['admin'],space,label:label()})
  for(const id of docs)await send(ticket,{action:'append',space,epoch:1,doc:id,label:label()})
  const find=async service=>(await service(ticket,{action:'list'})).spaces.find(item=>item.space===space)
  await assert.rejects(send(ticket,command))
  assert(before && !after)
  assert.equal((await find(send)).epoch,1)
  await assert.rejects(send(ticket,command))
  assert(after)
  for(const id of docs)assert(!existsSync(kit(id,'bob')))
  // A new station must authenticate the committed public keys before delivery.
  const tampered=station(keys,secret,relay,async(url,init)=>{
    const response=await fetch(url,init)
    if(JSON.parse(init.body).action!=='list')return response
    const body=await response.json()
    const room=body.spaces.find(item=>item.space===space)
    room.documents[0].logins[0].key=doc()
    return Response.json(body)
  })
  await assert.rejects(find(tampered))
  for(const id of docs)assert(!existsSync(kit(id,'bob')))
  const resumed=station(keys,secret,relay)
  const current=await find(resumed)
  assert.equal(current.epoch,2)
  assert.equal(current.roles.bob,'reader')
  assert(!JSON.stringify(current).includes('logins'))
  const copies=docs.map(id=>readFileSync(kit(id,'bob')))
  // The added device gets old content only after consent. It must never
  // inherit another device's signing or login identity.
  const fresh=new Set()
  for(const [i,id] of docs.entries()){
    const old=JSON.parse(readFileSync(join(keys,space,id,'admin.json')))
    const admin=JSON.parse(readFileSync(kit(id,'admin')))
    const bob=JSON.parse(copies[i])
    assert(admin.privateKey===old.privateKey && admin.privateKey!==bob.privateKey)
    assert(admin.loginPrivateKey!==old.loginPrivateKey && admin.loginPrivateKey!==bob.loginPrivateKey)
    for(const ring of ['keys','commentKeys','presenceKeys']){
      assert(admin[ring][0][1]===old[ring][0][1] && bob[ring][0][1]===old[ring][0][1])
      const next=admin[ring][1][1]
      assert(next===bob[ring][1][1] && next!==old[ring][0][1] && !fresh.has(next))
      fresh.add(next)
    }
  }
  await assert.rejects(resumed(ticket,{action:'append',epoch:1,space,doc:doc(),label:label()}))
  await assert.rejects(resumed(ticket,command))
  await find(resumed)
  for(const [i,id] of docs.entries())assert(copies[i].equals(readFileSync(kit(id,'bob'))))
  await lifecycle(keys,secret,relay,ticket,space,docs[0])
  console.log('Drive · panne avant écriture, refus, course SQL, accusé perdu et reprise vérifiés')
}

// Two commands with one revision must not both succeed, even if they reach
// PostgreSQL before either workstation has seen the other response.
async function lifecycle(keys,secret,relay,ticket,space,doc){
  const metadata=()=>randomBytes(64).toString('base64')
  const manage={action:'manage',space,epoch:2,doc,revision:1,operation:'rename',metadata:metadata()}
  let raced=false,lost=false
  const send=station(keys,secret,relay,async(url,init)=>{
    const data=JSON.parse(init.body)
    if(data.action!=='manage')return fetch(url,init)
    const mutate=patch=>fetch(url,{...init,body:JSON.stringify({...data,...patch})})
    for(const patch of [{owner:'v1'},{revision:0},{epoch:10},{operation:'erase'}]){
      const rejected=await mutate(patch)
      assert([400,403,409,422].includes(rejected.status))
      await rejected.body?.cancel()
    }
    if(data.operation==='rename'){
      const results=await Promise.all([mutate({}),mutate({operation:'move',metadata:metadata()})])
      assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
      raced=true
      return results.find(r=>r.ok)
    }
    if(data.operation==='restore'){
      const invalid=await mutate({documents:[]})
      assert([400,403,409,422].includes(invalid.status))
      const committed=await mutate({})
      assert.equal(committed.status,200)
      await committed.body?.cancel()
      lost=true
      throw Error('Accusé de restauration perdu')
    }
    return mutate({})
  })
  const read=async service=>{
    const result=await service(ticket,{action:'list'})
    return result.spaces.find(s=>s.space===space).documents.find(d=>d.doc===doc)
  }
  await send(ticket,manage)
  assert(raced)
  assert.equal((await read(send)).revision,2)
  await assert.rejects(send(ticket,manage))
  const trash={...manage,revision:2,operation:'trash',metadata:null}
  await send(ticket,trash)
  assert.equal((await read(send)).trashed,true)
  await assert.rejects(send(ticket,{...manage,revision:3}))
  const restore={...trash,revision:3,operation:'restore'}
  await assert.rejects(send(ticket,restore))
  assert(lost)
  const next=station(keys,secret,relay)
  const restored=await read(next)
  assert.equal(restored.revision,4)
  assert.equal(restored.trashed,false)
  await assert.rejects(next(ticket,restore))
  assert(existsSync(join(keys,space,'epoch-3',doc,'admin.json')))
  // At epoch 10 keep one restore and one urgent removal available.
  const roleChange=(epoch,role)=>next(ticket,{action:'change',space,epoch,target:'bob',role,history:false})
  for(let epoch=3;epoch<10;epoch++)await roleChange(epoch,epoch%2?'editor':'reader')
  await next(ticket,{...trash,revision:4,epoch:10})
  await assert.rejects(roleChange(10,'reader'))
  await roleChange(10,'remove')
  assert(!existsSync(join(keys,space,'epoch-11',doc,'bob.json')))
  await next(ticket,{...restore,revision:5,epoch:11})
  const limit=await read(next)
  assert.equal(limit.revision,6)
  assert.equal(limit.trashed,false)
  assert(existsSync(join(keys,space,'epoch-12',doc,'admin.json')))
  assert(!existsSync(join(keys,space,'epoch-12',doc,'bob.json')))
  await assert.rejects(next(ticket,{...trash,revision:6,epoch:12}))
  console.log('Catalogue Drive · CAS entre postes, corbeille et reprise après perte de la réponse vérifiés')
}
