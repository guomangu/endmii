import test from 'node:test'
import assert from 'node:assert/strict'
import {createRich,encodeRich,decodeRich} from '../portable/documents/rich.js'
import {openDocuments} from '../portable/documents/documents.js'
import {packArchive,restoreArchive} from '../portable/documents/archive.js'
import {openDrafts} from '../portable/documents/sync-drafts.js'
import {writeTransfer} from '../portable/documents/team-transfer.js'
import {createKeys,unlockKeys,seal,unseal,randomId} from '../portable/crypto.js'

const encode=s=>new TextEncoder().encode(s)
const keygen=()=>crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
const sample=createRich('Été 🌱')
sample.blocks.push({id:'p',type:'paragraph',text:'Texte privé'})
sample.comments.push({id:'c',blockId:'p',text:'Confidentiel'})
const file={format:'rich',name:'Test.guuu.json',bytes:encodeRich(sample)}

test('JSON UTF-8 strict, clés uniques, version et limite de deux Mio',()=>{
  assert.deepEqual(decodeRich(file.bytes),sample)
  const json=JSON.stringify(sample)
  const max=encode(json.padEnd(json.length+2*1024*1024-file.bytes.length))
  assert.deepEqual(decodeRich(max),sample)
  for(const bad of [Uint8Array.of(255),new Uint8Array(max.length+1),encode(json.replace('"v":1','"v":1,"v":1')),
    encode(json.replace('"v":1','"v":3')),encode(json.replace('"blockId":"p"','"blockId":"absent"'))])
    assert.throws(()=>decodeRich(bad))
  assert.throws(()=>encodeRich({...sample,title:'\ud800'}))
})

async function fixture(){
  const rows=new Map()
  const local={space:randomId(),key:await keygen(),snapshot:async()=>[...rows],
    install(entries){assert.equal(rows.size,0);for(const [path,row] of entries)rows.set(path,row)}}
  const store={qualified:true,simulated:true,get:path=>rows.get(path)??null,
    list:prefix=>({keys:[...rows.keys()].filter(path=>path.startsWith(prefix)),next:null}),
    put(path,bytes,condition){
      assert(condition.create?!rows.has(path):rows.get(path)?.etag===condition.match)
      rows.set(path,{bytes,etag:randomId()})
    }}
  return {local,docs:openDocuments({...local,store})}
}

test('Archive riche, corbeille et refus avant installation de contenu invalide authentifié',async()=>{
  const {local,docs}=await fixture(),target=await fixture(),password=randomId()
  const {id,revision}=await docs.create(file)
  await docs.remove(id,revision)
  const archive=await packArchive(local,password)
  assert(!Buffer.from(archive).includes('Confidentiel'))
  const scope='GUUU-document-archive-v1',header=archive.subarray(0,184)
  const key=await unlockKeys(header,password,scope)
  const plain=await unseal(key,archive.subarray(184),scope)
  plain[plain.length-1]=255
  const corrupted=archive.slice()
  corrupted.set(await seal(key,plain,scope),184)
  await assert.rejects(restoreArchive(target.local,password,corrupted))
  assert.equal((await target.local.snapshot()).length,0)
  assert.equal(await restoreArchive(target.local,password,archive),1)
  assert((await target.docs.read(id)).deleted)
  assert.deepEqual(decodeRich(await target.docs.exportBytes(id,revision)),sample)
  await docs.create({...file,bytes:encode('{}')})
  await assert.rejects(packArchive(local,password),/riche/)
})

test('Le transfert équipe refuse le format avant lecture du texte',async()=>{
  const profileScope='profil-test',revision=randomId()
  const {envelope:wrapped}=await createKeys(randomId(),profileScope)
  const docs={history:()=>[revision],read:()=>({format:'pdf',revision,get bytes(){assert.fail('lecture')}})}
  await assert.rejects(writeTransfer({profileScope,wrapped,docs,guard(){}},randomId(),revision,randomId()),error=>error.code!=='ERR_ASSERTION')
})

test('Brouillon riche et ancien en-tête texte, lecture après réouverture',async t=>{
  // Minimal asynchronous IndexedDB double for the encrypted record codec.
  const rows=new Map()
  const db={close(){},transaction(){
    const tx={objectStore:()=>({
      get(address){
        const request={result:rows.get(address)}
        queueMicrotask(()=>{request.onsuccess?.();tx.oncomplete()})
        return request
      },
      put(row,address){rows.set(address,row)}
    })}
    return tx
  }}
  const previous=Object.getOwnPropertyDescriptor(globalThis,'indexedDB')
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'indexedDB',previous);else delete globalThis.indexedDB})
  Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:{open(){
    const request={result:db}
    queueMicrotask(()=>request.onsuccess())
    return request
  }}})
  const options={space:randomId(),key:await keygen()}
  for(const draft of [{parent:null,name:'Texte.txt',bytes:encode('ancien')},{parent:null,...file}]){
    const writer=await openDrafts(options)
    await writer.read('new')
    await writer.save('new',draft)
    writer.close()
    const reader=await openDrafts(options)
    assert.deepEqual(await reader.read('new'),draft)
    await assert.rejects(reader.save('new',{...draft,format:'rich',bytes:encode('{}')}))
    reader.close()
  }
})
