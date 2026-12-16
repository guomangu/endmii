import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import assert from 'node:assert/strict'

// Origin-private disk, disposable Chromium profile. Never touches a personal directory.
const browser=await chromium.launch()
try{
  const page=await browser.newPage()
  await page.goto('http://127.0.0.1:1420/portable/')
  const result=await page.evaluate(async()=>{
    const {pickBackupStore}=await import('./local-backup.js')
    window.showDirectoryPicker=()=>navigator.storage.getDirectory()
    const c=new AbortController()
    const save=await pickBackupStore('export','test',c.signal)
    const id='a'.repeat(64),part='data/'+id+'/262144'
    const bytes=new Uint8Array(4194333).fill(42)
    await save.put('account.key',bytes.slice(0,184))
    await save.put('journal/'+id,bytes.slice(0,123))
    await save.put(part,bytes)
    let refused=0
    try{await save.put(part,new Uint8Array([0]))}catch(e){if(e.code==='exists')refused++}
    const read=await pickBackupStore('restore','test',c.signal)
    try{await read.put(part,bytes)}catch{refused++}
    try{await read.get('../secret',1)}catch{refused++}
    try{await read.get(part,1)}catch{refused++}
    const items=await read.list('journal/')
    const data=await read.get(part,bytes.length)
    c.abort()
    try{await read.get(part,bytes.length)}catch{refused++}
    return [refused,items.length,items[0]==='journal/'+id,data.length,data.every(x=>x===42)]
  })
  assert.deepEqual(result,[5,1,true,4194333,true])
  console.log('Dossier local, bloc au-delà de 1 Tio, refus de remplacement et annulation OK')
}finally{await browser.close()}
