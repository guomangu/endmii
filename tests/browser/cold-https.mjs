import {chromium} from 'playwright'
import https from 'node:https'
import http2 from 'node:http2'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
// Real browser OPTIONS + GET over HTTPS. The certificate is temporary
// and only its generated public key is trusted in this isolated browser.
function certificate(){
  const cwd=fs.mkdtempSync(join(tmpdir(),'guuu-test-'))
  try{
    const ssl=(args,input)=>execFileSync('openssl',args,{cwd,input,stdio:['pipe','pipe','pipe']})
    ssl(['req','-x509','-newkey','rsa:2048','-nodes','-keyout','key.pem','-out','cert.pem',
      '-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1'])
    const pub=ssl(['x509','-in','cert.pem','-pubkey','-noout'])
    const der=ssl(['pkey','-pubin','-outform','DER'],pub)
    return {pin:ssl(['dgst','-sha256','-binary'],der).toString('base64'),
      cert:fs.readFileSync(join(cwd,'cert.pem')),key:fs.readFileSync(join(cwd,'key.pem'))}
  }finally{fs.rmSync(cwd,{recursive:true})}
}
const delayMs=Number(process.argv.find(arg=>arg.startsWith('--delay='))?.slice(8) ?? 50)
assert.ok(Number.isInteger(delayMs) && delayMs>=0 && delayMs<=1000)
const pages=[]
const {cert,key,pin}=certificate()
const host='demo.s3.eu-west-4.example.invalid'
const site=http.createServer((req,res)=>{
  const path=req.url==='/portable/'?'/portable/index.html':req.url
  if(!/^\/portable\/[a-z0-9_-]+\.(?:js|html|css|png)$/.test(path)){
    res.writeHead(404);res.end();return
  }
  const mime={js:'text/javascript',html:'text/html',css:'text/css',png:'image/png'}
  res.setHeader('Content-Type',mime[path.split('.').pop()])
  fs.createReadStream(new URL('../..'+path,import.meta.url)).on('error',()=>res.destroy()).pipe(res)
})
await new Promise(r=>site.listen(0,'127.0.0.1',r))
const origin='http://127.0.0.1:'+site.address().port
const base=origin+'/portable/'
let data,get=0,pre=0,missing=0,peak=0,active=0
const listen=process.argv.includes("--http2")?http2.createSecureServer:https.createServer
const server=listen({key,cert},(req,res)=>{
  const url=new URL(req.url,'https://'+host)
  const filter=url.searchParams.get('prefix')
  res.setHeader('Access-Control-Allow-Origin',origin)
  res.setHeader('Access-Control-Allow-Methods','GET')
  res.setHeader('Access-Control-Allow-Headers','authorization,x-amz-content-sha256,x-amz-date')
  res.setHeader('Access-Control-Allow-Private-Network','true')
  peak=Math.max(peak,++active)
  setTimeout(()=>{
    active--
    if(req.method==='OPTIONS'){ pre++;res.writeHead(204);res.end();return }
    get++
    if(filter){
      const keys=Object.keys(data).filter(k=>k.startsWith(filter)).sort()
      const offset=url.searchParams.get('continuation-token')==='next' ? 1000 : 0
      const rows=keys.slice(offset,offset+1000)
      const more=keys.length>offset+rows.length
      if(filter.endsWith('/journal/'))pages.push(rows.length)
      return res.end('<ListBucketResult><Prefix>'+filter+'</Prefix><IsTruncated>'+more+'</IsTruncated>'+
        (more?'<NextContinuationToken>next</NextContinuationToken>':'')+'<KeyCount>'+rows.length+'</KeyCount>'+
        rows.map(k=>'<Contents><Key>'+k+'</Key><Size>'+Buffer.byteLength(data[k],'base64')+'</Size></Contents>').join('')+'</ListBucketResult>')
    }
    const val=data[url.pathname.slice(1)]
    if(!val){missing++;res.writeHead(403);return res.end()}
    res.end(Buffer.from(val,'base64'))
  },delayMs)
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
  browser=await chromium.launch({args:['--ignore-certificate-errors-spki-list='+pin,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
  const seed=await browser.newPage()
  await seed.goto(base)
  const config={url:'https://'+host,region:'eu-west-4',username:'demo',password:'synthetic-passphrase',accessKey:'example-access',secretKey:'example-secret'}
  data=await seed.evaluate(async config=>{
    const {createKeys,randomId,seal}=await import('./crypto.js')
    const {accountId}=await import('./engine.js')
    const prefix='guuu-portable-v1/'+await accountId(config)+'/'
    const {key,envelope}=await createKeys(config.password,prefix)
    const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)))
    const out={[prefix+'account.key']:b64(envelope)}
    let clock=0
    async function add(name,parent,folder){
      const id=randomId(),path=prefix+'journal/'+id
      const event={id,v:1,clock:++clock,op:'add',name,parent,folder,type:folder?'':'video/x-matroska',size:folder?0:4e9,modified:Date.now(),secret:folder?'':randomId()}
      out[path]=b64(await seal(key,new TextEncoder().encode(JSON.stringify(event)),path))
      return id
    }
    for(let i=0;i<25;i++){
      const folder=await add('Films '+i,'',true)
      for(let j=0;j<55+(i<5?1:0);j++)await add('Film '+i+'-'+j+'.mkv',folder,false)
    }
    return out
  },config)
  await seed.close()
  const page=await browser.newPage()
  page.on('pageerror',err=>console.log(err.message))
  page.on('requestfailed',req=>console.log(req.failure().errorText))
  await page.addInitScript(({host,port})=>{
    const send=window.fetch.bind(window)
    window.fetch=(url,options)=>{
      const u=new URL(url)
      if(u.hostname!==host)throw Error('Unexpected origin')
      return send('https://127.0.0.1:'+port+u.pathname+u.search,options)
    }
  },{host,port:server.address().port})
  await page.goto(base)
  for(const [id,value] of Object.entries(config))await page.fill('#'+id,value)
  const timeout=30000+600*delayMs
  await page.evaluate(()=>{
    document.querySelector('#connect').addEventListener('click',()=>{
      const start=performance.now()
      const timer=new MutationObserver(()=>{
        const elapsed=Math.round(performance.now()-start)
        if(document.querySelector('#early-folders button')?.getClientRects().length)
          window.firstFolderMs ??= elapsed
        if(document.querySelector('#entries .open')?.getClientRects().length){
          window.navigationMs=elapsed
          timer.disconnect()
        }
      })
      timer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']})
    },{once:true,capture:true})
  })
  await page.click('#connect')
  await page.waitForFunction(()=>window.navigationMs!==undefined||document.querySelector('#error').textContent,null,{timeout})
  const {firstFolderMs,navigationMs}=await page.evaluate(()=>({firstFolderMs:window.firstFolderMs,navigationMs:window.navigationMs}))
  console.log({protocol:process.argv.includes("--http2")?"h2":"http1",delayMs,firstFolderMs,navigationMs,pages,pre,get,missing,peak,err:await page.textContent('#error')})
  assert.equal(await page.locator('#entries .open').count(),25)
  await page.locator('#sections button').filter({hasText:'Vidéos'}).click()
  console.log(await page.textContent('#count'))
  assert.match(await page.textContent('#count'),/^1380 /)
  assert.deepEqual(pages,[1000,405])
  assert.equal(get,1409)
  assert.ok(pre>0)
  assert.equal(missing,0)
  assert.ok(firstFolderMs<navigationMs && navigationMs<timeout)
}finally{await browser?.close();server.close();site.close()}
