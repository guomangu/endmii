import test from 'node:test'
import assert from 'node:assert/strict'
import {driveTransferLimit,readDriveTransfer,writeDriveTransfer} from '../portable/documents/drive-transfer.js'
import {readTransfer} from '../portable/documents/team-transfer.js'

const password='transfert fictif de test'
const note={name:'Essai.MD',format:'md',revision:'a'.repeat(64),
  bytes:new TextEncoder().encode('\uFEFF# Été\r\nLigne\rSuite\n')}
const limit=2*1024*1024

test('Drive vers notes · UTF-8 brut, BOM, séparateurs mixtes, périmètre dédié et verrouillage',async()=>{
  const file=await writeDriveTransfer(note,password)
  assert.deepEqual(await readDriveTransfer(new Blob([file]),password),note)
  await assert.rejects(readDriveTransfer(file,'mauvais secret'))
  await assert.rejects(readTransfer(file,password))
  let calls=0
  await assert.rejects(readDriveTransfer(file,password,()=>{if(++calls===3) throw Error('Verrouillé')}),/Verrouillé/)
  file[file.length-1]^=1
  await assert.rejects(readDriveTransfer(file,password))
})

test('Drive vers notes · TXT de 2 Mio, refus des données binaires et des champs supplémentaires',async()=>{
  const txt={...note,name:'limite.txt',format:'txt',bytes:new Uint8Array(limit).fill(65)}
  const file=await writeDriveTransfer(txt,password)
  assert.ok(file.length<=driveTransferLimit)
  assert.deepEqual(await readDriveTransfer(file,password),txt)
  for(const patch of [{name:'../note.md'},{name:'x.txt'},{format:'pdf'},{revision:'abc'},
    {name:'x'.repeat(301)+'.md'},{folder:'test'},{history:[]},{key:'test'},
    {bytes:new Uint8Array([0])},{bytes:new Uint8Array([255])},{bytes:new Uint8Array(limit+1)}])
    await assert.rejects(writeDriveTransfer({...note,...patch},password))
  await assert.rejects(readDriveTransfer(new Uint8Array(driveTransferLimit+1),password))
  await assert.rejects(writeDriveTransfer(note,'court'))
})
