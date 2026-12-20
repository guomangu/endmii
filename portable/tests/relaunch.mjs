import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {origin,objects,storage,unexpected} from './mock-s3.mjs'
import {readFile,mkdtemp,rm,mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
await mkdir(new URL('../../target/',import.meta.url),{recursive:true})
const dir=await mkdtemp(new URL('../../target/resume-',import.meta.url))
let ctx,puts=[]
try{
for(const create of [true,false]){
 const stop=Promise.withResolvers()
 ctx=await chromium.launchPersistentContext(dir,{serviceWorkers:'block',args:['--host-resolver-rules=MAP * ~NOTFOUND']})
 const page=ctx.pages()[0],site='https://qa.example.org/'
 await page.route('**/*',async r=>{
   const req=r.request(),url=req.url()
   if(url===site)return r.fulfill({contentType:'text/html',body:'<!doctype html>'})
   if(url.startsWith(site)&&/^[a-z0-9-]+\.js$/.test(url.slice(site.length)))return r.fulfill({contentType:'text/javascript',body:await readFile(new URL('../'+url.slice(site.length),import.meta.url))})
   if(url.startsWith(origin+'/')&&url.includes('/data/')&&req.method()==='PUT'){
     const idx=url.split('/').pop()
     if(idx==='1'&&create){await r.abort('internetdisconnected');stop.resolve();return}
     puts.push(idx)
   }
   if(!url.startsWith(origin+'/')){unexpected.push(req.method());return r.abort()}
   return storage(r)
 })
 await page.goto(site)
 const work=page.evaluate(async({create,url})=>{
  const {open}=await import('./engine.js')
  const session=await open({url,username:'essai',region:'eu-west-4',accessKey:'demo',secretKey:'demo'},'mot-de-passe-factice',{create})
  const bytes=new Uint8Array(4194304*2+37)
  for(let i=0;i<bytes.length;i++)bytes[i]=i%251
  const file=new File([bytes],'confidentiel.bin',{lastModified:1})
  // Interrupt after exactly one persisted block. Concurrent PUTs can finish out of order.
  await session.upload('',[file],()=>{},{sequential:true})
  let offset=0
  for await(const part of session.chunks(session.entries[0].id)){
   for(const v of part)if(v!==bytes[offset++])throw Error('contenu')
  }
  return [session.entries.length,offset]
 },{create,url:origin})
 if(create){
  await Promise.race([work,stop.promise])
  assert.deepEqual(puts,['0'])
  assert.ok(await page.evaluate(()=>localStorage.length>0&&!JSON.stringify(localStorage).includes('confidentiel.bin')))
  work.catch(()=>{})
 }else{
  assert.deepEqual(await work,[1,8388645])
  assert.deepEqual(puts,['0','1','2'])
  assert.deepEqual(unexpected,[])
  console.log('RESTART_OK',puts)
 }
 await ctx.close();ctx=null
}
}finally{await ctx?.close();await rm(dir,{recursive:true,force:true})}
