import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {openOutbox} from './outbox.mjs'
import {signAcceptance,signMessage} from './signatures.mjs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {copyFile,mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {randomId} from '../../portable/crypto.js'
import {teamClient} from './client.mjs'

const key = () => crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
const scope = {org:'atelier',space:'agenda',doc:'bilan'}
const identity = (device,role='editor',org=scope.org) => ({
  ...scope,org,device,role,token:randomId(),
  ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
    privateKeyEncoding:{type:'pkcs8',format:'pem'}})
})
const context = ({org,space,doc,device},epoch=1) => ({org,space,doc,device,epoch,generation:1})
const query = (user,epoch=1) => ({...context(user,epoch),channel:'text',after:0})

async function lab(t,seeds) {
  const dir = await mkdtemp(join(tmpdir(),'guuu-team-'))
  const path = join(dir,'lab.sqlite')
  for (const user of seeds) {
    user.authors = new Map(seeds.filter(row=>row.org===user.org && row.space===user.space && row.doc===user.doc)
      .map(row=>[row.device,row.publicKey]))
  }
  let child, url
  async function stop(signal='SIGTERM') {
    if (!child || child.exitCode!==null || child.signalCode!==null) return
    const exit = once(child,'exit')
    child.kill(signal)
    await exit
  }
  t.after(async()=>{ await stop(); await rm(dir,{recursive:true,force:true}) })
  async function start(rows=[],restored=false) {
    child = spawn(process.execPath,[fileURLToPath(new URL('./relay.mjs',import.meta.url)),path,...(restored?['--restored']:[])],
      {stdio:['pipe','pipe','inherit'],env:{}})
    const lines = createInterface({input:child.stdout})
    child.stdin.end(JSON.stringify(rows.map(({privateKey,authors,...row})=>row))+'\n')
    const {value} = await lines[Symbol.asyncIterator]().next()
    assert.match(value,/^http:\/\/127\.0\.0\.1:\d+$/)
    url = value
  }
  async function request(route,token,body) {
    const response = await fetch(url+'/'+route,{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(body)})
    if (!response.ok) throw Object.assign(new Error('HTTP '+response.status),{status:response.status})
    return response.json()
  }
  await start(seeds)
  return {request,stop,start,dir}
}

test('Trois éditeurs, accusé perdu, reprise SQLite et retrait hors ligne',{timeout:30000},async t=>{
  const a = identity('alice'), b = identity('bob'), c = identity('camille')
  const admin = identity('responsable','admin')
  const other = identity('alice','editor','autre')
  const users = [a,b,c,admin,other]
  const {request,stop,start,dir} = await lab(t,users)
  const initial = await key()
  function open(user,transport=request,keys=new Map([[1,initial]])) {
    const client = teamClient({...user,keys,request:transport})
    t.after(()=>client.close())
    return client
  }
  let drop = true
  const first = open(a,async(...args)=>{
    const result = await request(...args)
    if (drop && args[0]==='append') {
      drop = false
      throw Error('Accusé perdu')
    }
    return result
  })
  const second = open(b), third = open(c)
  const contributions = ['ALPHA-FICTIF','BRAVO-FICTIF','CHARLIE-FICTIF']
  const clients = [first,second,third]
  await Promise.all(clients.map((client,i)=>client.insert(0,contributions[i])))
  await assert.rejects(first.sync(),/Accusé perdu/)
  assert.equal(first.pending,1)
  await stop('SIGKILL')
  await assert.rejects(second.sync())
  assert.equal(second.pending,1)
  await start()
  await Promise.all(clients.map(client=>client.sync()))
  await Promise.all(clients.map(client=>client.sync()))
  for (const client of clients) {
    assert.equal(client.pending,0)
    assert.equal(client.after,3)
    assert.equal(client.text,first.text)
    for (const part of contributions) assert.equal(client.text.split(part).length,2)
  }
  t.diagnostic('Convergence à la séquence 3 après redémarrage et répétition de l’envoi')
  const isolated = open(other,request,new Map([[1,await key()]]))
  await isolated.sync()
  assert.equal(isolated.text,'')
  await isolated.insert(0,'AUTRE-ENTREPRISE')
  await isolated.sync()
  await first.sync()
  assert.equal(first.after,3)
  assert.equal(first.text.includes('AUTRE-ENTREPRISE'),false)
  await third.insert(0,'HORS-LIGNE')
  await request('revoke',admin.token,{...context(admin),target:c.device})
  await assert.rejects(third.sync(),{status:403})
  assert.equal(third.pending,1)
  await assert.rejects(request('pull',c.token,query(c)),{status:403})
  const [record] = (await request('pull',a.token,query(a))).messages
  const {seq,...body} = record
  await assert.rejects(request('append',a.token,body),{status:409})
  await request('rotate',admin.token,context(admin))
  await assert.rejects(request('append',a.token,body),{status:409})
  const rotated = await key()
  for (const client of [first,second]) await client.setEpoch(2,rotated)
  await first.insert(0,'APRÈS-ROTATION')
  await first.sync()
  await second.sync()
  assert.equal(second.text,first.text)
  assert.equal(first.after,4)
  assert.ok(!first.text.includes('HORS-LIGNE'))
  await stop('SIGKILL')
  await start()
  await assert.rejects(request('pull',c.token,query(c,2)),{status:403})
  const restored = open(b,request,new Map([[1,initial],[2,rotated]]))
  await restored.setEpoch(2,rotated)
  await restored.sync()
  assert.equal(restored.text,first.text)
  for (const file of await readdir(dir)) {
    const bytes = await readFile(join(dir,file))
    for (const value of [...contributions,...users.map(user=>user.token),'APRÈS-ROTATION'])
      assert.equal(bytes.includes(value),false)
  }
})

test('Cloisonnement, rôles, idempotence, message altéré et séquence manquante',async t=>{
  const editor = identity('e'), reader = identity('r','reader'), commenter = identity('c','commenter')
  const {request} = await lab(t,[editor,reader,commenter])
  const keys = new Map([[1,await key()]])
  const user = teamClient({...editor,request,keys})
  t.after(()=>user.close())
  await user.insert(0,'première')
  await user.sync()
  const {messages:[{seq,...message}]} = await request('pull',reader.token,query(reader))
  assert.equal(seq,1)
  assert.equal((await request('append',editor.token,message)).seq,1)
  const changed = {...message,cipher:Buffer.from(randomId()).toString('base64')}
  await assert.rejects(request('append',editor.token,changed),{status:409})
  for (const item of [reader,commenter])
    await assert.rejects(request('append',item.token,{...message,device:item.device}),{status:403})
  const comment = {...message,device:commenter.device,channel:'comment'}
  comment.signature = signMessage(comment,commenter.privateKey)
  await request('append',commenter.token,comment)
  const forged = {...message,operation:randomId()}
  forged.signature = signMessage(forged,reader.privateKey)
  await assert.rejects(request('append',editor.token,forged),{status:403})
  for (const delta of [{org:'autre'},{space:'autre'},{doc:'autre'},{device:reader.device}])
    await assert.rejects(request('pull',editor.token,{...query(editor),...delta}),{status:403})
  await assert.rejects(request('revoke',editor.token,{...context(editor),target:reader.device}),{status:403})
  for (const faulty of [{...message,seq:2},{...changed,seq:1},{...forged,seq:1}]) {
    const device = teamClient({...reader,keys,request:async()=>({messages:[faulty]})})
    await assert.rejects(device.sync())
    assert.equal(device.text,'')
    assert.equal(device.after,0)
    device.close()
  }
})

test('Modifications concurrentes, file réouverte et convergence après suppression',async t=>{
  const a = identity('a'), b = identity('b')
  const {request} = await lab(t,[a,b])
  const keys = new Map([[1,await key()]])
  const outbox = new Map()
  const alice = teamClient({...a,keys,request,outbox})
  const bob = teamClient({...b,keys,request})
  await alice.insert(0,'début 🌱 fin')
  await alice.sync()
  await bob.sync()
  await assert.rejects(alice.replace(6,1,'🌿'))
  await alice.replace(6,2,'🌿')
  await bob.replace(8,4,'')
  alice.close()
  const again = teamClient({...a,keys,request,outbox})
  await bob.sync()
  await again.sync()
  await bob.sync()
  assert.equal(again.text,'début 🌿')
  assert.equal(bob.text,again.text)
  assert.equal(outbox.size,0)
  again.close()
  bob.close()
})

test('Arrêt brutal du client, reprise chiffrée et déduplication après perte de réponse',async t=>{
  const a = identity('mobile')
  const {dir,request} = await lab(t,[a])
  const path = join(dir,'client.sqlite')
  const keyBytes = Array.from(crypto.getRandomValues(new Uint8Array(32)))
  const text = 'BROUILLON-FICTIF-APRÈS-COUPURE'
  const child = spawn(process.execPath,[fileURLToPath(new URL('./offline.mjs',import.meta.url))],
    {stdio:['pipe','pipe','inherit'],env:{}})
  t.after(()=>child.kill('SIGKILL'))
  const lines = createInterface({input:child.stdout})
  child.stdin.end(JSON.stringify({user:a,keyBytes,path,text}))
  assert.equal((await lines[Symbol.asyncIterator]().next()).value,'committed')
  const exited = once(child,'exit')
  child.kill('SIGKILL')
  await exited
  const bytes = await readFile(path)
  for (const value of [text,a.privateKey,a.token]) assert.equal(bytes.includes(value),false)
  const key = await crypto.subtle.importKey('raw',Uint8Array.from(keyBytes),'AES-GCM',false,['encrypt','decrypt'])
  const keys = new Map([[1,key]])
  let outbox = openOutbox(path,a)
  assert.equal(outbox.size,1)
  const resumed = teamClient({...a,keys,outbox,request:async(...args)=>{
    await request(...args)
    throw Error('Réponse perdue')
  }})
  await assert.rejects(resumed.sync(),/Réponse perdue/)
  resumed.close()
  outbox.close()
  outbox = openOutbox(path,a)
  const final = teamClient({...a,keys,outbox,request})
  await final.sync()
  assert.equal(final.text,text)
  assert.equal(final.after,1)
  assert.equal(outbox.size,0)
  final.close()
  outbox.close()
})

test('Invitation nominative, deux acceptations concurrentes, annulation et restauration ancienne',async t=>{
  const admin = identity('responsable','admin')
  const guest = identity('invite','reader')
  const {request,dir,stop,start} = await lab(t,[admin])
  const subject = 'personne-fictive'
  const prepare = async()=>{
    const inviteId = randomId()
    await request('invite',admin.token,{...context(admin),target:guest.device,subject,
      role:guest.role,publicKey:guest.publicKey,inviteId})
    const body = {...context(guest),subject,inviteId}
    return {...body,proof:signAcceptance(body,guest.token,guest.privateKey)}
  }
  const cancelled = await prepare()
  await request('cancel',admin.token,{...context(admin),inviteId:cancelled.inviteId})
  const reject = err=>[400,403,409].includes(err.status)
  await assert.rejects(request('accept',guest.token,cancelled),reject)
  const invitation = await prepare()
  const accept = ()=>request('accept',guest.token,invitation)
  const mismatch = {...invitation,subject:'tiers'}
  mismatch.proof = signAcceptance(mismatch,guest.token,guest.privateKey)
  await assert.rejects(request('accept',guest.token,mismatch),reject)
  await assert.rejects(request('accept',randomId(),invitation),reject)
  await stop()
  const db = join(dir,'lab.sqlite'), backup = join(dir,'previous.sqlite')
  await copyFile(db,backup)
  await start()
  const attempts = await Promise.allSettled([accept(),accept()])
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1)
  await request('pull',guest.token,query(guest))
  await stop()
  await start()
  await assert.rejects(accept(),reject)
  await stop()
  await copyFile(backup,db)
  await start([],true)
  await assert.rejects(accept(),reject)
  await assert.rejects(request('pull',admin.token,query(admin)),reject)
  await stop()
  await start()
  await assert.rejects(accept(),reject)
})

test('Une file saturée ne modifie ni le texte validé ni la prochaine révision',async t=>{
  const a = identity('a'), b = identity('b')
  const {request} = await lab(t,[a,b])
  const keys = new Map([[1,await key()]])
  const outbox = new Map()
  const first = teamClient({...a,keys,request,outbox})
  const second = teamClient({...b,keys,request})
  t.after(()=>{ first.close(); second.close() })
  await first.insert(0,'avant')
  await first.sync()
  outbox.set = ()=>{ throw Error('quota') }
  await assert.rejects(first.replace(0,5,'invalide'),/quota/)
  assert.equal(first.text,'avant')
  assert.equal(first.pending,0)
  delete outbox.set
  await second.sync()
  await second.insert(5,' après')
  await second.sync()
  await first.sync()
  await first.insert(5,' et')
  await first.sync()
  await second.sync()
  assert.equal(second.text,'avant et après')
  assert.equal(second.text,first.text)
  assert.equal(second.after,3)
})
