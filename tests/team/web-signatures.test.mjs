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
