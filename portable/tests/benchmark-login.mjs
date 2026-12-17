import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {createKeys,seal,randomId} from '../crypto.js'
import {accountId} from '../engine.js'

// Prepare the encrypted bucket outside the timed browser, without warming its KDF.
const config={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',
  accessKey:randomId(),secretKey:randomId(),password:randomId()}
const prefix='guuu-portable-v1/'+await accountId(config)+'/'
const {key,envelope}=await createKeys(config.password,prefix)
const objects=[[prefix+'account.key',Buffer.from(envelope).toString('base64')]]
const folders=50,films=500,delay=100
async function add(parent,name,folder){
  const id=randomId(),path=prefix+'journal/'+id
  const event={v:1,id,clock:objects.length,op:'add',parent,name,folder,modified:1700000000000,
    size:folder?0:4_000_000_000,type:folder?'':'video/mp4',secret:folder?'':randomId()}
  objects.push([path,Buffer.from(await seal(key,Buffer.from(JSON.stringify(event)),path)).toString('base64')])
  return id
}
for(let i=0;i<folders;i++){
  const parent=await add('','Collection '+i,true)
  for(let j=0;j<films/folders;j++) await add(parent,'Film '+i+'-'+j+'.mp4',false)
}
const native=process.argv.includes('--native')
const base=native?'http://127.0.0.1:1420/portable/':'https://guuu.fr/portable/'
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:900}})
  let errors=0
  page.on('pageerror',()=>errors++)
  await page.route('**/*',async route=>{
    const url=route.request().url()
    if(url.startsWith(base) && /^([a-z0-9-]+\.(js|css)|manifest\.webmanifest|guuu-\d+\.png)?$/.test(url.slice(base.length))){
      const file=url.slice(base.length)||'index.html'
      const body=await readFile(new URL('../'+file,import.meta.url))
      const contentType={js:'text/javascript',css:'text/css',html:'text/html',png:'image/png',webmanifest:'application/manifest+json'}
      return route.fulfill({body,contentType:contentType[file.split('.').pop()]})
    }
    errors++
    return route.abort()
  })
  if(native) await page.addInitScript(()=>{
    window.takeGuuuJournal=()=>({
      postMessage(raw){
        const {id,url,authorization}=JSON.parse(raw)
        window.fakeJournal(id,url,authorization,this)
      }
    })
  })
  await page.goto(base)
  await page.evaluate(({origin,objects,delay,prefix})=>{
    const bucket=new Map(objects.map(([path,b64])=>[path,Uint8Array.from(atob(b64),c=>c.charCodeAt(0))]))
    const seen=new Set()
    const stats=window.stats={list:0,get:0,journal:0,blocks:0,peak:0,invalid:0}
    let active=0
    const encoded=new Map(objects)
    stats.native=0
    window.fakeJournal=async(id,url,auth,port)=>{
      const name=new URL(url).pathname.slice(1)
      if(!url.startsWith(origin+'/'+prefix+'journal/') || !encoded.has(name) ||
         !auth?.startsWith('AWS4-HMAC-SHA256 ')) stats.invalid++
      stats.peak=Math.max(stats.peak,++active)
      await new Promise(resolve=>setTimeout(resolve,delay))
      active--
      stats.native++
      stats.journal=seen.add(name).size
      port.onmessage({data:JSON.stringify({id,status:200,body:encoded.get(name)})})
    }
    window.fetch=async(path,{method,signal,headers})=>{
      const url=new URL(path),name=url.pathname.slice(1)
      if(name.includes('/data/')) stats.blocks++
      if(method!=='GET'||url.origin!==origin||!new Headers(headers).has('Authorization')){
        stats.invalid++
        return new Response('',{status:403})
      }
      stats.peak=Math.max(stats.peak,++active)
      await new Promise(resolve=>setTimeout(resolve,delay))
      active--
      signal.throwIfAborted()
      const filter=url.searchParams.get('prefix')
      if(filter?.startsWith(prefix)){
        stats.list++
        const rows=[...bucket.keys()].filter(k=>k.startsWith(filter)).sort()
        return new Response('<ListBucketResult><Prefix>'+filter+'</Prefix><IsTruncated>false</IsTruncated>'+
          '<KeyCount>'+rows.length+'</KeyCount>'+rows.map(k=>'<Contents><Key>'+k+'</Key><Size>'+bucket.get(k).length+'</Size></Contents>').join('')+'</ListBucketResult>')
      }
      stats.get++
      if(!bucket.has(name)) return new Response('',{status:404})
      if(name.includes('/journal/')) stats.journal=seen.add(name).size
      return new Response(bucket.get(name))
    }
    document.querySelector('#login').addEventListener('submit',()=>{window.start=performance.now()},true)
  },{origin:config.url,objects,delay,prefix})
  for(const [id,value] of Object.entries(config)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.waitForFunction(count=>document.querySelector('#drive').offsetWidth &&
    document.querySelectorAll('#entries .entry .open').length===count,folders,{timeout:65000})
  const stats=await page.evaluate(()=>({...window.stats,elapsedMs:Math.round(performance.now()-window.start)}))
  await page.fill('#search','Film')
  await page.locator('#count').filter({hasText:/^500 éléments/}).waitFor({timeout:5000})
  console.log(JSON.stringify({films,folders,bytesPerFilm:4_000_000_000,delayMs:delay,...stats}))
  assert.equal(errors+stats.invalid+stats.blocks,0)
  assert.equal(stats.journal,films+folders)
  assert.equal(stats.native,native?films+folders:0)
  if(native) assert.ok(stats.peak<=24)
  assert.ok(stats.elapsedMs>0 && stats.elapsedMs<60000)
}finally{await browser.close()}
