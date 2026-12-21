import {launchFixture} from './launch-fixture.mjs'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const browser=await launchFixture()
try{
  async function profile(){
    const page=await browser.newPage()
    await page.route('**/*',async route=>{
      const {origin,pathname}=new URL(route.request().url())
      if(origin!=='https://app.invalid')return route.abort()
      if(pathname==='/')return route.fulfill({body:'<!DOCTYPE html>',contentType:'text/html'})
      assert.match(pathname,/^\/[a-z0-9-]+\.js$/)
      await route.fulfill({body:await readFile(new URL('..'+pathname,import.meta.url)),contentType:'text/javascript'})
    })
    await page.goto('https://app.invalid')
    await page.evaluate(async()=>{
      window.api=await import('./publication.js')
      window.db=await api.publicationStore(new Uint8Array(32),'scope')
      window.phrase='synthetic-only-0123456789'
    })
    return page
  }
  const owner=await profile()
  const kit=await owner.evaluate(async()=>{
    const objects=new Map()
    let refs,root,active=0,peak=0,checkpoint,fetches=0
    window.fetch=async(url,{body})=>{
      const data=JSON.parse(body)
      switch(url.split('/').pop()){
        case 'create':return Response.json({})
        case 'begin':return Response.json({version:1,attempt:'A'.repeat(22)})
        case 'catalog':refs=data.objects;return Response.json({})
        case 'verify':{
          const bytes=new TextEncoder().encode(refs.map(o=>[o.objectId,o.size,o.digest,o.role].join(':')+'\n').join(''))
          const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
          return Response.json({verified:true,catalogDigest:btoa(String.fromCharCode(...hash)).replaceAll('+','-').replaceAll('/','_').slice(0,-1)})
        }
        case 'status':return Response.json({version:1,state:'committed'})
        case 'commit':root=refs.at(-1);return Response.json({version:1})
        case 'open':return Response.json({version:1,rootId:root.objectId,...root})
        case 'object':fetches++;return new Response(objects.get(data.objectId))
        default:throw Error()
      }
    }
    const origin='https://relay.invalid'
    const options={origin,token:'test',phrase,entries:[{id:'a',path:'été.txt',size:4194305},{id:'b',path:'b',size:1},{id:'c',path:'c',size:0}],
      read:async(_,a,b)=>{
        peak=Math.max(peak,++active)
        await new Promise(resolve=>setTimeout(resolve,10))
        active--
        return new Uint8Array(b-a).fill(a?2:1)
      },check:()=>{},save:r=>{
        if(r.commit)checkpoint=structuredClone(r)
        return db.save(r)
      },put:(_,id,b)=>objects.set(id,b)}
    const record=await api.publish(options)
    if(peak!==2)throw Error('concurrency')
    const resumed=await api.publish({...options,previous:checkpoint,phrase:'',put:()=>{throw Error('duplicate')}})
    if(resumed.fragment!==record.fragment||resumed.version!==1)throw Error('resume')
    fetches=0
    const guest=await api.openPublication(record.fragment,origin,phrase)
    if(fetches!==2 || guest.entries.map(e=>e.path).join()!=='été.txt,b,c')throw Error('lazy index/order')
    const chunk=await guest.read(guest.entries[0],4194303,4194305)
    if(chunk.join()!=='1,2')throw Error('range')
    objects.get(refs.find(r=>r.size===4194304+29).objectId)[20]^=1
    if(await guest.read(guest.entries[0],0,1).then(()=>true,()=>false))throw Error('corruption')
    return db.exportKit(record.id,phrase+'kit')
  })
  assert(!kit.includes('été'))
  const clean=await profile()
  await assert.rejects(clean.evaluate(s=>db.importKit(s,phrase),kit))
  await clean.evaluate(s=>db.importKit(s,phrase+'kit'),kit)
  assert.equal(await clean.evaluate(async()=>(await db.list())[0].selection[0].path),'été.txt')
  await assert.rejects(clean.evaluate(s=>db.importKit(s,phrase+'kit'),kit))
  console.log('Publication, plage interblocs, corruption, kit vierge et doublon OK')
}finally{await browser.close()}
