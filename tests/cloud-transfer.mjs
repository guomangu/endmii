import test from 'node:test'
import assert from 'node:assert/strict'
import {createKeys} from '../portable/crypto.js'
import {writeTransfer,readTransfer,writeTeamRich,readTeamRich,teamImport} from '../portable/documents/team-transfer.js'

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

import {encodeRich,decodeRich} from '../portable/documents/rich.js'
import {openDocuments} from '../portable/documents/documents.js'

const rich={v:2,title:'Équipe',comments:[],blocks:[
  {type:'heading',id:'h',text:'Titre privé'},
  {type:'paragraph',id:'p',text:'🌿\nTexte'},
  {type:'list',id:'l',items:['a','b','c']},
  {type:'table',id:'t',rows:[['A','B'],['C','D']]}
]}
const secret='transfert de test local'

test('Transferts riches authentifiés et séparés par direction',async()=>{
  const profileScope='profil-test'
  const {envelope:wrapped}=await createKeys('autre secret de test',profileScope)
  const revision='c'.repeat(64),name='Note.guuu.json',format='rich'
  const docs={history:()=>[revision],read:()=>({name,revision,format,bytes:encodeRich(rich)})}
  const bytes=await writeTransfer({docs,wrapped,profileScope,guard(){}},'id',revision,secret)
  assert.deepEqual(await readTransfer(bytes,secret),{name,format,revision,rich})
  assert(!Buffer.from(bytes).includes('Titre privé'))
  await assert.rejects(readTeamRich(bytes,secret))
  const inverse=await writeTeamRich(rich,secret)
  await assert.rejects(readTransfer(inverse,secret))
  await assert.rejects(readTeamRich(inverse,secret+'!'))
  inverse[inverse.length-1]^=1
  await assert.rejects(readTeamRich(inverse,secret))
  let checks=0
  await assert.rejects(writeTeamRich(rich,secret,()=>{if(++checks===2)throw Error('verrouillé')}),/verrouillé/)
})

test('Même fichier équipe relu, une seule nouvelle identité sans écrasement',async()=>{
  const rows=new Map()
  const store={simulated:true,qualified:true,get:path=>rows.get(path)??null,
    put(path,bytes,condition){
      if(!condition.create || rows.has(path))throw Object.assign(Error('collision'),{status:412})
      rows.set(path,{bytes,etag:'test'})
    }}
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const docs=openDocuments({key,space:'test',store})
  const file=await writeTeamRich({v:1,blocks:rich.blocks},secret)
  const first=await readTeamRich(file,secret),second=await readTeamRich(file,secret)
  assert.deepEqual(first,second)
  const imported=await docs.importOnce(teamImport(first))
  assert.notEqual(imported.id,first.id)
  assert.deepEqual(await docs.importOnce(teamImport(second)),{id:imported.id,status:'duplicate'})
  assert.deepEqual(decodeRich(await docs.exportBytes(imported.id)),first.rich)
  const drive=await docs.importOnce({name:'a.txt',format:'txt',revision:first.id,bytes:Uint8Array.of(65)})
  assert.notEqual(drive.id,imported.id)
  await assert.rejects(docs.importOnce(teamImport({...first,rich})))
  assert.equal(rows.size,6)
})

test('Aucune suppression silencieuse des contenus incompatibles',async()=>{
  for(const patch of [
    {comments:[{id:'c',blockId:'h',text:'privé'}]},{title:'Retour\r'},{blocks:[]},
    {blocks:[{id:'x',type:'link',label:'exemple',url:'https://example.invalid/'}]},
    {blocks:[{id:'x',type:'list',items:['a']}]},
    {blocks:[{id:'x',type:'table',rows:[['a']]}]},
    {blocks:[{id:'x',type:'paragraph',text:'a\rb'}]},
    {blocks:[{id:'x',type:'paragraph',text:'x'.repeat(64001)}]},
    {blocks:Array.from({length:129},(_,i)=>({id:String(i),type:'paragraph',text:''}))}
  ]) await assert.rejects(writeTeamRich({...rich,...patch},secret))
  await assert.rejects(readTeamRich(new Uint8Array(512*1024+1),secret))
})
