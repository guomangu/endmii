// Offline, synthetic provider only. The immutable source can contain old
// objects whose PostgreSQL pointer has been replaced. Never copy those.
import {createHash,createPublicKey,verify} from 'node:crypto'
import {localObjects} from './objects.mjs'

const digest=data=>createHash('sha256').update(data).digest('hex')
function check(ok){
  if(!ok)throw new Error('Inventaire des instantanés invalide')
}
function bytea(value,min,max=min){
  check(typeof value==='string' && value.startsWith('\\x') && value.length>=2+2*min &&
    value.length<=2+2*max && value.length%2===0 && /^[a-f0-9]+$/.test(value.slice(2)))
  return Buffer.from(value.slice(2),'hex')
}
function inventory(dump){
  const rows=dump?.tables?.snapshots
  check(Array.isArray(rows)&&rows.length<=1024)
  const seen=new Set(),expected=new Map()
  for(const row of rows){
    const {org,space,doc,generation,channel,epoch,frontier,device,version}=row
    check(channel==='text'&&version===1&&[org,space,doc,device].every(id=>
      typeof id==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(id)))
    check([generation,epoch,frontier].every(n=>Number.isSafeInteger(n)&&n>0))
    const scope=JSON.stringify([org,space,doc,generation])
    check(!seen.has(scope))
    seen.add(scope)
    const signature=bytea(row.signature,64)
    const key=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:bytea(row.public_key,32).toString('base64url')}})
    const authenticate=bytes=>{
      const signed=['GUUU-team-snapshot-v1',org,space,doc,device,epoch,generation,frontier,channel,version,bytes.toString('base64')]
      check(verify(null,Buffer.from(JSON.stringify(signed)),key,signature))
    }
    if(row.object_sha256===null){
      authenticate(bytea(row.payload,29,675000))
      continue
    }
    check(row.payload===null)
    const hash=bytea(row.object_sha256,32)
    // Mirror object_key in collaboration/src/lib.rs (serde_json byte arrays).
    const context=['GUUU-object-snapshot-v1',org,space,doc,generation,channel,epoch,frontier,device,[...signature],[...hash]]
    const name='snapshots/'+digest(JSON.stringify(context))+'.bin'
    expected.set(name,bytes=>{
      check(bytes.length>=29&&bytes.length<=675000&&digest(bytes)===hash.toString('hex'))
      authenticate(bytes)
    })
  }
  return expected
}

export async function captureObjects(s3,dump){
  const store=localObjects(s3),result=[]
  let total=0
  for(const [key,validate] of inventory(dump)){
    const bytes=store.read(key)
    total+=bytes.length
    check(total<=64*1024*1024)
    validate(bytes)
    result.push({key,body:bytes.toString('base64')})
  }
  return result
}

export async function restoreObjects(s3,dump,objects){
  const store=localObjects(s3),expected=inventory(dump),pending=new Map()
  check(Array.isArray(objects)&&objects.length===expected.size)
  let total=0
  for(const entry of objects){
    const {key,body}=entry
    check(Object.keys(entry).length===2&&expected.has(key)&&!pending.has(key))
    check(typeof body==='string'&&body.length<=900000)
    const bytes=Buffer.from(body,'base64')
    total+=bytes.length
    check(total<=64*1024*1024&&bytes.toString('base64')===body)
    expected.get(key)(bytes)
    pending.set(key,bytes)
  }
  // All checks and inserts are synchronous: no interleaved HTTP writes.
  for(const key of store.keys()){
    check(pending.has(key)&&store.read(key).equals(pending.get(key)))
    pending.delete(key)
  }
  for(const [key,bytes] of pending)store.insert(key,bytes)
  for(const [key,validate] of expected)validate(store.read(key))
}
