import assert from 'node:assert/strict'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'

const base='http://127.0.0.1:1420/portable/'
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
try {
  const page=await browser.newPage({serviceWorkers:'block'})
  let unexpected=0
  page.on('pageerror',()=>unexpected++)
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(base) && route.request().method()==='GET') return route.continue()
    unexpected++
    return route.abort()
  })
  await page.goto(base)
  const snapshot=await page.evaluate(async()=>{
    const {createKeys,randomId,sha256,seal}=await import('./crypto.js')
    const {encodeTrust}=await import('./trust.js')
    const account=randomId(),password=randomId(),event=randomId()
    const prefix='guuu-portable-v1/'+account+'/'
    const {key,envelope}=await createKeys(password,prefix)
    const ciphertext=await seal(key,new Uint8Array([42]),prefix+'journal/'+event)
    const digest=await sha256(ciphertext)
    const blob=await encodeTrust(key,account,new Map([[event,digest]]))
    return {account,password,event,prefix,digest,envelope:[...envelope],bytes:[...new Uint8Array(await blob.arrayBuffer())]}
  })
  await page.reload()
  const results=await page.evaluate(async snapshot=>{
    const {unlockKeys,randomId}=await import('./crypto.js')
    const {decodeTrust,compareTrust}=await import('./trust.js')
    const {account,password,event,prefix,digest,envelope,bytes}=snapshot
    const key=await unlockKeys(new Uint8Array(envelope),password,prefix)
    const file=new File([new Uint8Array(bytes)],'repere.guuutrust')
    const reference=await decodeTrust(key,account,file)
    const rejected=async fn=>{try {await fn();return false} catch {return true}}
    return [
      compareTrust(reference,new Map([[event,digest],[randomId(),randomId()]])),
      await rejected(()=>compareTrust(reference,new Map())),
      await rejected(()=>compareTrust(reference,new Map([[event,randomId()]]))),
      await rejected(()=>decodeTrust(key,randomId(),file))
    ]
  },snapshot)
  assert.deepEqual(results,[1,true,true,true])
  assert.equal(unexpected,0)
  console.log('Repère après rechargement, ajout accepté, perte, substitution et autre compte refusés')
} finally { await browser.close() }
