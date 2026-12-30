// Three local test clients. Only the child process owns the transient SQLite store.
import {spawn} from 'node:child_process'
import {generateKeyPairSync} from 'node:crypto'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {randomId} from '../../portable/crypto.js'
import {teamClient} from './client.mjs'

const scope = {org:'atelier',space:'essai',doc:'note'}
const key = () => crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])

function check(ok,status=400) {
  if (!ok) throw Object.assign(Error('Action collaborative refusée.'),{status})
}

function identity(role) {
  return {...scope,device:randomId(),role,token:randomId(),
    ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
      privateKeyEncoding:{type:'pkcs8',format:'pem'}})}
}

async function start(seeds) {
  const relay = fileURLToPath(new URL('./relay.mjs',import.meta.url))
  const child = spawn(process.execPath,[relay,':memory:'],{stdio:['pipe','pipe','inherit'],env:{}})
  const terminate = () => child.kill('SIGKILL')
  process.once('exit',terminate)
  const exited = new Promise(resolve=>child.once('close',()=>{
    process.off('exit',terminate)
    resolve()
  }))
  async function stop() {
    if (child.exitCode===null && child.signalCode===null) child.kill()
    const timeout = setTimeout(()=>child.kill('SIGKILL'),2000)
    try { await exited } finally { clearTimeout(timeout) }
  }
  const lines = createInterface({input:child.stdout})
  try {
    const signal = AbortSignal.timeout(5000)
    const ready = Promise.race([
      once(lines,'line',{signal}),
      once(child,'exit',{signal}).then(()=>check(false,503)),
      once(child.stdin,'error',{signal}).then(()=>check(false,503))
    ])
    child.stdin.end(JSON.stringify(seeds)+'\n')
    const [url] = await ready
    check(/^http:\/\/127\.0\.0\.1:\d+$/.test(url),503)
    async function request(route,token,body) {
      const response = await fetch(url+'/'+route,{method:'POST',redirect:'error',
        signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify(body)})
      const result = await response.json()
      check(response.ok,response.status)
      return result
    }
    return {request,stop}
  } catch (error) {
    await stop()
    throw error
  } finally { lines.close() }
}

// Compare code points to avoid splitting a surrogate pair, then use UTF-16
// offsets for Y.Text. Keep unchanged runs so concurrent edits can survive.
async function edit(client,before,text) {
  check(typeof text==='string' && text.length<=16000 && text.isWellFormed())
  check(before===client.text,409)
  if (before===text) return
  const a = [...before], b = [...text]
  let start = 0, endA = a.length, endB = b.length
  while (start<endA && start<endB && a[start]===b[start]) start++
  while (endA>start && endB>start && a[endA-1]===b[endB-1]) { endA--; endB-- }
  await client.replace(a.slice(0,start).join('').length,a.slice(start,endA).join('').length,
    b.slice(start,endB).join(''))
}

export async function createSession() {
  const users = Array.from({length:3},()=>identity('editor'))
  const admin = identity('admin')
  delete admin.privateKey
  const authors = new Map(users.map(user=>[user.device,user.publicKey]))
  const keys = new Map([[1,await key()]])
  const {request,stop} = await start([...users,admin].map(({privateKey,...seed})=>seed))
  const clients = []
  let epoch = 1, tail = Promise.resolve(), closing
  function close() {
    closing ??= tail.then(async()=>{
      for (const entry of clients) entry.client?.close()
      clients.length = 0
      admin.token = null
      await stop()
    })
    return closing
  }
  try {
    for (const user of users) clients.push({device:user.device,online:true,
      client:teamClient({...user,keys,authors,request})})
  } catch (error) {
    await close()
    throw error
  }

  keys.clear()
  users.length = 0

  function state({client,online,frozen}) {
    if (frozen) return {...frozen}
    return {text:client.text,online,revoked:false,pending:client.pending,after:client.after}
  }

  async function sync() {
    // Flush all writers before pulling other clients. The last writer already
    // pulled every earlier publication in its own sync.
    const online = clients.filter(entry=>entry.online)
    const writers = online.filter(entry=>entry.client.pending)
    for (const entry of writers) await entry.client.sync()
    for (const entry of online) if (entry!==writers.at(-1)) await entry.client.sync()
  }

  async function revoke(entry) {
    check(!clients.some(other=>other!==entry && !other.online && other.client?.pending),409)
    await sync()
    const next = await key()
    const context = {...scope,device:admin.device,epoch,generation:1}
    await request('revoke',admin.token,{...context,target:entry.device})
    entry.online = false
    entry.frozen = {...state(entry),revoked:true}
    entry.client.close()
    entry.client = null
    const rotated = await request('rotate',admin.token,context)
    check(rotated.epoch===epoch+1 && !rotated.blocked,409)
    epoch = rotated.epoch
    for (const other of clients) other.client?.setEpoch(epoch,next)
  }

  async function execute({action,index,before,text}) {
    if (action!=='state') {
      check(Number.isInteger(index) && index>=0 && index<clients.length)
      const entry = clients[index]
      check(entry.client,403)
      if (action==='edit') await edit(entry.client,before,text)
      else if (action==='toggle') entry.online = !entry.online
      else if (action==='revoke') await revoke(entry)
      else check(false)
      await sync()
    }
    return {clients:clients.map(state),epoch}
  }

  async function run(body) {
    check(!closing,409)
    check(body && typeof body==='object' && !Array.isArray(body))
    const snapshot = {...body}
    const task = tail.then(()=>execute(snapshot))
    tail = task.catch(()=>{})
    return task
  }
  return {run,close}
}
