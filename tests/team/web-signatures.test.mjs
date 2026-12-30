import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,randomBytes} from 'node:crypto'
import * as node from './signatures.mjs'
import * as web from './web-signatures.mjs'
import {teamClient} from './client.mjs'

function identity() {
  return generateKeyPairSync('ed25519',{
    privateKeyEncoding:{format:'pem',type:'pkcs8'},
    publicKeyEncoding:{format:'pem',type:'spki'}
  })
}

test('Interopérabilité Ed25519 WebCrypto et relais Node',async()=>{
  const {privateKey,publicKey}=identity()
  const body={org:'demo',space:'essai',doc:'note',device:'alpha',epoch:1,generation:1,
    operation:'a'.repeat(64),channel:'text',v:1,cipher:web.base64(randomBytes(675000))}
  const signature=await web.signMessage(body,privateKey)
  assert.equal(signature,node.signMessage(body,privateKey))
  const signed={...body,signature,seq:42}
  assert.ok(node.verifyMessage(signed,publicKey))
  assert.ok(await web.verifyMessage(signed,publicKey))
  assert.equal(await web.verifyMessage(signed,identity().publicKey),false)
  for (const patch of [{epoch:2},{cipher:'AAAA'},{device:'beta'},{signature:signature.slice(0,-1)+' '}])
    assert.equal(await web.verifyMessage({...signed,...patch},publicKey),false)
  assert.throws(()=>web.decode64('YQ'))
  assert.throws(()=>web.decode64('YR=='))
  assert.deepEqual(web.decode64('YQ=='),new Uint8Array([97]))
})

test('Fermer pendant la signature empêche la mise en file',async t=>{
  const {privateKey,publicKey}=identity()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const outbox=new Map()
  const client=teamClient({org:'demo',space:'essai',doc:'note',device:'a',keys:[[1,key]],
    privateKey,authors:[['a',publicKey]],outbox})
  const sign=crypto.subtle.sign.bind(crypto.subtle)
  t.mock.method(crypto.subtle,'sign',async(...args)=>{
    const signature=await sign(...args)
    client.close()
    return signature
  })
  await assert.rejects(client.insert(0,'texte fictif'),/fermé/)
  assert.equal(outbox.size,0)
})

test('Invitation de Camille, séparation des kits et preuve compatible avec le relais',async t=>{
  const root=await mkdtemp(join(tmpdir(),'guuu-guest-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const directory=join(root,'kits')
  execFileSync(process.execPath,[fileURLToPath(new URL('./browser-kits.mjs',import.meta.url)),directory])
  const read=async name=>JSON.parse(await readFile(join(directory,name+'.json'),'utf8'))
  const guest=await read('guest-1'),card=await read('guest-public'),identity=await read('guest-identity')
  const seeds=await read('relay')
  assert.equal(seeds.length,5)
  assert.ok(seeds.every(row=>row.device!=='guest' && !row.privateKey))
  assert.equal(guest.role,'commenter')
  assert.equal(guest.device,'guest')
  assert.equal(guest.epoch,1)
  const {org,space,doc,device,epoch,privateKey,token}=guest
  const publicKey=new Map(guest.authors).get('guest')
  assert.deepEqual(card,{org,space,doc,device,epoch,subject:'Camille-test',publicKey})
  assert.deepEqual(identity,{...card,privateKey,token})
  const files=await readdir(directory)
  assert.ok(!files.includes('guest-2.json'))
  for(const file of files.filter(name=>/-[12]\.json$/.test(name))){
    const kit=await read(file.slice(0,-5))
    assert.equal(new Map(kit.authors).size,6)
    assert.deepEqual(kit.authors,guest.authors)
    for(const field of ['keys','commentKeys','presenceKeys'])
      assert.deepEqual(guest[field],kit[field].slice(0,1))
  }
  const body={org,space,doc,device,epoch,generation:1,subject:card.subject,inviteId:randomBytes(32).toString('hex')}
  const proof=await web.signAcceptance(body,token,privateKey)
  assert.equal(proof,node.signAcceptance(body,token,privateKey))
  assert.ok(node.verifyAcceptance({...body,proof},token,publicKey))
  assert.equal(node.verifyAcceptance({...body,proof},token+'x',publicKey),false)
  assert.equal(node.verifyAcceptance({...body,proof,subject:'Autre'},token,publicKey),false)
})

test('Une importation par client et par auteur, chaque signature reste vérifiée',async t=>{
  const {privateKey,publicKey}=identity()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const scope={org:'demo',space:'essai',doc:'note',keys:[[1,key]],authors:[['a',publicKey]]}
  const outbox=new Map()
  const writer=teamClient({...scope,device:'a',privateKey,outbox})
  try{
    await writer.insert(0,'A')
    await writer.insert(1,'B')
  }finally{writer.close()}
  const rows=Array.from(outbox.values(),(row,i)=>({...row,seq:i+1}))
  // Reuse a well-formed signature on the wrong message after the first import.
  let forged=true
  async function request(route,token,{after}){
    assert.equal(route,'pull')
    return {messages:rows.slice(after).map(row=>forged && row.seq===2 ?
      {...row,signature:rows[0].signature}:row)}
  }
  const imports=t.mock.method(crypto.subtle,'importKey')
  const checks=t.mock.method(crypto.subtle,'verify')
  function counts(expectedImports,expectedChecks){
    assert.equal(imports.mock.calls.filter(({arguments:args})=>args[0]==='spki').length,expectedImports)
    assert.equal(checks.mock.callCount(),expectedChecks)
  }
  const reader=()=>teamClient({...scope,device:'b',role:'reader',request})
  const first=reader()
  t.after(()=>first.close())
  await assert.rejects(first.sync(),/Message collaboratif invalide/)
  assert.equal(first.text,'A')
  assert.equal(first.after,1)
  counts(1,2)
  forged=false
  await first.sync()
  assert.equal(first.text,'AB')
  counts(1,3)
  const second=reader()
  t.after(()=>second.close())
  await second.sync()
  assert.equal(second.text,'AB')
  counts(2,5)
})
