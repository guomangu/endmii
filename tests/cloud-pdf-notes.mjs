import test from 'node:test'
import assert from 'node:assert/strict'
import {createKeys,seal} from '../portable/crypto.js'
import {savePdfNotes,openPdfNotes} from '../portable/documents/pdf-annotations.js'

const hash='a'.repeat(64),password='secret fictif 123'
const pages=[[-10,12,180,220],[0,0,400,800]]
const note={hash,page:1,x:-10,y:219.75,text:'Note privée 🌿'}
const pdf={hash,pages}
const save=(notes,context=pdf)=>savePdfNotes({...context,notes},password)

test('Copie chiffrée liée au PDF et à toutes ses pages, sans mutation en vol',async()=>{
  const input={...note}
  const task=save([input])
  input.text='autre'
  const file=await task
  assert(file.length<=128*1024)
  for(const secret of [hash,note.text,password]) assert(!Buffer.from(file).includes(secret))
  const copy=file.slice()
  const reading=openPdfNotes(copy,password,pdf)
  copy.fill(0)
  assert.deepEqual(await reading,[note])
  await assert.rejects(openPdfNotes(file,password,{hash:'b'.repeat(64),pages}))
  await assert.rejects(openPdfNotes(file,password,{hash,pages:[pages[0],[0,0,400,801]]}))
  await assert.rejects(openPdfNotes(file,password+'!',pdf))
  file[file.length-1]^=1
  await assert.rejects(openPdfNotes(file,password,pdf))
})

test('Bornes inclusives et refus des annotations hors page ou malformées',async()=>{
  const context={hash,pages:Array(20).fill(pages[1])}
  const notes=Array(100).fill({...note,page:20,x:400,y:0,text:'🌿'.repeat(60)})
  assert.deepEqual(await openPdfNotes(await save(notes,context),password,context),notes)
  for(const patch of [{page:0},{page:1.5},{page:3},{hash:'b'.repeat(64)},{x:NaN},
    {x:-11},{y:221},{y:Infinity},{text:' '},{text:'🌿'.repeat(61)},{text:'\ud800'},
    {text:'invalide\0'},{extra:true}]) await assert.rejects(save([{...note,...patch}]))
  for(const views of [[],Array(21).fill(pages[0]),[[0,0,0,1]],[[0,0,1,Infinity]],[[1,2,3]]])
    await assert.rejects(save([],{hash,pages:views}))
  await assert.rejects(save(Array(101).fill(note)))
  await assert.rejects(save([],{hash:'xyz',pages}))
  await assert.rejects(savePdfNotes({...pdf,notes:[]},'🌿'.repeat(6)))
  await assert.rejects(openPdfNotes(new Uint8Array(128*1024+1),password,pdf))
})

test('Même authentifiés, UTF-8 invalide, clés dupliquées et versions inconnues sont refusés',async()=>{
  const scope='GUUU-pdf-annotations-v1'
  const {key,envelope}=await createKeys(password,scope)
  const json=JSON.stringify({v:1,hash,pages,notes:[note]})
  const encoder=new TextEncoder()
  const invalid=encoder.encode(json)
  invalid[invalid.indexOf(78)]=255
  for(const plain of [invalid,encoder.encode(json.replace('"v":1','"v":2')),
    encoder.encode(json.replace('"v":1','"v":1,"v":1'))]){
    const bytes=Buffer.concat([envelope,await seal(key,plain,scope)])
    await assert.rejects(openPdfNotes(bytes,password,pdf))
  }
})
