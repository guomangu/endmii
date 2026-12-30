// Synthetic, single-process laboratory. Times include event-loop contention.
// Traffic counts JSON payloads only. The outage advances a virtual clock.
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {randomId} from '../../portable/crypto.js'
import {teamClient} from './client.mjs'
import {startRelay} from './relay.mjs'

const p95 = samples => Math.ceil(samples.sort((a,b)=>a-b)[Math.ceil(samples.length*0.95)-1])
const now = () => performance.now()
const outageMs = 600000
const rttMs = 50

async function scenario(editors,initialBytes) {
  const started = now()
  const users = Array.from({length:editors+1},(_,i)=>({
    org:'lab',space:'bench',doc:'note',device:'device'+i,token:randomId(),
    role:i === editors ? 'reader' : 'editor',
    ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
      privateKeyEncoding:{type:'pkcs8',format:'pem'}})
  }))
  const authors = new Map(users.map(u=>[u.device,u.publicKey]))
  const keys = new Map([[1,await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])]])
  const ack = new Map(), recovered = new Map()
  const clients = [], local = [], sync = []
  let relay, clock = 0, reconnectAt = 0, duplicate = false, disorder = false
  let requests = 0, sentBytes = 0, receivedBytes = 0, peakRssBytes = process.memoryUsage.rss()
  const sample = () => { peakRssBytes = Math.max(peakRssBytes,process.memoryUsage.rss()) }
  const timer = setInterval(sample,20)
  const dir = await mkdtemp(join(tmpdir(),'guuu-load-'))
  async function send(route,token,body) {
    if (clock < reconnectAt) throw Error('offline')
    const payload = JSON.stringify(body)
    await wait(rttMs/2)
    requests++
    sentBytes += Buffer.byteLength(payload)
    const res = await fetch(relay.url+'/'+route,{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:payload})
    const data = await res.text()
    receivedBytes += Buffer.byteLength(data)
    assert.equal(res.status,200)
    await wait(rttMs/2)
    return JSON.parse(data)
  }
  async function request(route,token,body) {
    const reply = await send(route,token,body)
    if (route === 'append') {
      assert(!ack.has(reply.seq))
      ack.set(reply.seq,body.operation)
      if (duplicate) {
        duplicate = false
        assert.equal((await send(route,token,body)).seq,reply.seq)
      }
    } else if (token === users.at(-1).token) {
      if (disorder) {
        assert(reply.messages.length >= 2)
        disorder = false
        reply.messages.reverse()
      } else {
        for (const row of reply.messages) recovered.set(row.seq,row.operation)
      }
    }
    return reply
  }
  const open = user => teamClient({...user,keys,authors,request})
  const marker = i => '['+i+']'
  try {
    relay = await startRelay(join(dir,'lab.sqlite'),users.map(({privateKey,...seed})=>seed))
    for (const user of users.slice(0,editors)) clients.push(open(user))
    const chunk = 512*1024
    for (let i=0;i<initialBytes;i+=chunk)
      await clients[0].insert(i,'x'.repeat(Math.min(chunk,initialBytes-i)))
    await clients[0].sync()
    // Limit concurrent full-document downloads during initial provisioning.
    for (let i=1;i<editors;i+=3)
      await Promise.all(clients.slice(i,i+3).map(c=>c.sync()))
    for (const c of clients) assert.equal(c.text.length,initialBytes)

    reconnectAt = clock + outageMs
    await Promise.all(clients.map(async (c,i)=>{
      const begin = now()
      await c.insert(initialBytes/2,marker(i))
      local.push(now()-begin)
      await assert.rejects(c.sync(),/offline/)
      assert.equal(c.pending,1)
    }))
    clock += outageMs
    duplicate = true
    const reconnected = now()
    const expected = Math.ceil(initialBytes/chunk)+editors
    await Promise.all(clients.map(async c=>{
      await c.sync()
      if (c.after < expected) await c.sync()
      assert.equal(c.pending,0)
      assert.equal(c.after,expected)
      sync.push(now()-reconnected)
    }))
    assert.equal(duplicate,false)
    assert.equal(ack.size,expected)
    const fresh = open(users.at(-1))
    clients.push(fresh)
    disorder = true
    await assert.rejects(fresh.sync(),/Message collaboratif invalide/)
    assert.equal(fresh.after,0)
    await fresh.sync()
    assert.equal(fresh.after,expected)
    assert.deepEqual(recovered,ack)
    const result = fresh.text
    for (const c of clients) assert.equal(c.text,result)
    for (let i=0;i<editors;i++) assert(result.includes(marker(i)))
    assert.equal(result.replace(/\[\d+\]/g,''),'x'.repeat(initialBytes))
    sample()
    console.log(JSON.stringify({editors,initialBytes,outageMs,rttMs,requests,sentBytes,receivedBytes,
      sequences:expected,recovered:recovered.size,localP95Ms:p95(local),syncP95Ms:p95(sync),
      elapsedMs:Math.ceil(now()-started),peakRssBytes}))
  } finally {
    clearInterval(timer)
    for (const c of clients) c.close()
    try { await relay?.close() } finally { await rm(dir,{recursive:true,force:true}) }
  }
}

for (const size of [100*1024,2*1024*1024])
  for (const editors of [1,5,20]) await scenario(editors,size)
