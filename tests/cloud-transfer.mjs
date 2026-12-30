import test from 'node:test'
import assert from 'node:assert/strict'
import {createKeys} from '../portable/crypto.js'
import {writeTransfer,readTransfer} from '../portable/documents/team-transfer.js'

test('Copie personnelle publiée, sans historique, refus des branches et limites',async()=>{
  const password='profil fictif de test',secret='transfert fictif de test'
  const profileScope='profil-test'
  const {envelope:wrapped}=await createKeys(password,profileScope)
  const revision='a'.repeat(64)
  const doc={name:'lettre.txt',format:'txt',revision,bytes:new TextEncoder().encode('\uFEFFBonjour\r\n'),draft:'secret'}
  const docs={history:async()=>[revision],read:async()=>doc}
  const ctx={docs,wrapped,profileScope,guard(){}}
  const write=(pass=secret,rev=revision)=>writeTransfer(ctx,'note',rev,pass)
  const bytes=await write()
  assert.deepEqual(await readTransfer(bytes,secret),{name:doc.name,format:'txt',revision,text:'Bonjour\n'})
  await assert.rejects(write(password),/différent/)
  await assert.rejects(write(secret,'b'.repeat(64)),/publiée/)
  await assert.rejects(readTransfer(bytes,password))
  bytes[200]^=1
  await assert.rejects(readTransfer(bytes,secret))
  doc.bytes=new Uint8Array(64001).fill(65)
  await assert.rejects(write(),/invalide/)
  doc.bytes=new Uint8Array()
  doc.format='pdf'
  await assert.rejects(write(),/invalide/)
  ctx.guard=()=>{throw Error('Verrouillé')}
  await assert.rejects(write(),/Verrouillé/)
})
