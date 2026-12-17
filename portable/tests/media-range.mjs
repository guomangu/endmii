import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const base='http://127.0.0.1:1420/portable/'
const dir=mkdtempSync(fileURLToPath(new URL('./fixture-',import.meta.url)))
const gap=5*1024**3-600000
// Replace 32-bit chunk offsets with co64 and insert one 64-bit free box.
// Only the two occupied ends exist in memory, never the 5 GiB gap.
function boxes(bytes){
  const result=[]
  for(let i=0;i<bytes.length;){
    const size=bytes.readUInt32BE(i)
    assert.ok(size>=8 && i+size<=bytes.length)
    let name=bytes.toString('ascii',i+4,i+8),body=bytes.subarray(i+8,i+size)
    if(['moov','trak','mdia','minf','stbl'].includes(name)) body=Buffer.concat(boxes(body))
    if(name==='stco'){
      name='co64'
      const offsets=Buffer.alloc(8+body.readUInt32BE(4)*8)
      body.copy(offsets,0,0,8)
      for(let j=8;j<body.length;j+=4)
        offsets.writeBigUInt64BE(BigInt(gap+body.readUInt32BE(j)),8+(j-8)*2)
      body=offsets
    }
    const header=Buffer.alloc(8)
    header.writeUInt32BE(body.length+8)
    header.write(name,4)
    result.push(Buffer.concat([header,body]))
    i+=size
  }
  return result
}
function clip(name,seconds){
  const path=dir+'/'+name
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=10:d='+seconds,
    '-c:v','libvpx-vp9','-b:v','100k','-g','20','-deadline','realtime','-cpu-used','8','-threads','2','-an',path])
  return readFileSync(path)
}
let browser
try{
  const [ftyp,...rest]=boxes(clip('film.mp4',75))
  assert.equal(ftyp.toString('ascii',4,8),'ftyp')
  const free=Buffer.alloc(16)
  free.writeUInt32BE(1)
  free.write('free',4)
  free.writeBigUInt64BE(BigInt(gap),8)
  const head=Buffer.concat([ftyp,free]),tail=Buffer.concat(rest)
  assert.ok(tail.includes('co64'))
  const size=ftyp.length+gap+tail.length
  browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  const context=await browser.newContext({serviceWorkers:'allow'})
  const page=await context.newPage()
  const errors=[]
  context.on('page',p=>p.on('pageerror',error=>errors.push(error.message)))
  page.on('pageerror',error=>errors.push(error.message))
  page.setDefaultTimeout(15000)
  await page.goto(base)
  await page.evaluate(async({head,tail,size})=>{
    const {openRange}=await import('./media-range.js')
    const {preview,closeViewer}=await import('./viewer.js')
    const decode=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0))
    const last=decode(tail)
    const ends=[[0,decode(head)],[size-last.length,last]]
    const entry={id:'film',name:'film.mp4',size,resume:0}
    const controller=new AbortController()
    const part=4*1024**2
    window.blocks=[]
    window.whole=0
    const session={
      access:'owner',preferences:{},entries:[entry],signal:controller.signal,
      resume:(_,time)=>{entry.resume=time},
      read(){window.whole++;throw new Error('Lecture intégrale interdite')},
      async *chunks(id,index,{signal}){
        signal.throwIfAborted()
        blocks.push(index)
        const start=index*part,end=Math.min(start+part,size)
        if(id!==entry.id || !Number.isInteger(index) || index<0 || end<=start || blocks.length>50)
          throw new Error('Accès hors limites')
        const bytes=new Uint8Array(end-start)
        for(const [offset,data] of ends){
          const from=Math.max(start,offset),to=Math.min(end,offset+data.length)
          if(to>from) bytes.set(data.subarray(from-offset,to-offset),from-start)
        }
        yield bytes
      }
    }
    window.routeMedia=()=>openRange(session,entry,'video/mp4')
    window.showMovie=()=>preview(session,entry)
    window.finishMovie=async()=>{await closeViewer();return entry.resume}
    window.lockMovie=()=>{session.locked=true;controller.abort()}
    window.link=await routeMedia()
    if(!link) throw new Error('Service worker non disponible')
  },{head:head.toString('base64'),tail:tail.toString('base64'),size})
  const url=await page.evaluate(()=>window.link.url)
  assert.ok(url.startsWith(base+'__media/'))
  const probe=(range,method='GET',target=page,resource=url)=>target.evaluate(async({range,method,resource})=>{
    const r=await fetch(resource,{method,headers:range?{Range:range}:{}})
    const data=r.status===206 && Number(r.headers.get('Content-Length'))<=64?
      [...new Uint8Array(await r.arrayBuffer())]:[]
    await r.body?.cancel().catch(()=>{})
    return {status:r.status,length:r.headers.get('Content-Length'),range:r.headers.get('Content-Range'),
      cache:r.headers.get('Cache-Control'),data}
  },{range,method,resource})
  const metadata=await probe(null,'HEAD')
  assert.equal(metadata.status,200)
  assert.equal(metadata.length,String(size))
  assert.equal(metadata.cache,'no-store')
  for(const range of ['bytes='+size+'-','bytes=8-5','bytes=-0','bytes=0-1,4-5']){
    const invalid=await probe(range)
    assert.equal(invalid.status,416)
    assert.equal(invalid.range,'bytes */'+size)
  }
  assert.deepEqual(await page.evaluate(()=>blocks),[])
  const other=await context.newPage()
  await other.goto(base)
  assert.ok([403,404].includes((await probe('bytes=0-7','GET',other)).status))
  await other.close()
  assert.deepEqual((await probe('bytes=0-7')).data,[...head.subarray(0,8)])
  for(const range of ['bytes=-23','bytes='+(size-23)+'-']){
    const response=await probe(range)
    assert.equal(response.status,206)
    assert.equal(response.range,'bytes '+(size-23)+'-'+(size-1)+'/'+size)
    assert.deepEqual(response.data,[...tail.subarray(-23)])
  }
  const boundary=5*1024**3
  const cross=await probe('bytes='+(boundary-8)+'-'+(boundary+7))
  const cut=boundary-(size-tail.length)
  assert.equal(cross.status,206)
  assert.deepEqual(cross.data,[...tail.subarray(cut-8,cut+8)])
  await page.evaluate(()=>link.close())
  assert.equal((await probe('bytes=0-7')).status,404)
  await page.evaluate(()=>{blocks.length=0;return showMovie()})
  const player=page.locator('dialog.guuu-viewer video')
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2)
  await player.evaluate(async el=>{await el.play()})
  await page.waitForFunction(()=>document.querySelector('video').currentTime>0)
  await player.evaluate(el=>{el.pause();el.currentTime=63})
  await page.waitForFunction(()=>{const v=document.querySelector('video');return !v.seeking && v.currentTime>=63 && v.readyState>=2})
  assert.equal(await page.evaluate(()=>finishMovie()),63)
  await page.evaluate(()=>showMovie())
  await page.waitForFunction(()=>{const v=document.querySelector('video');return v.readyState>=2 && v.currentTime>=63})
  const reads=await page.evaluate(()=>blocks)
  assert.ok(reads.length<50 && reads.includes(0) && reads.some(i=>i>=1024))
  assert.equal(await page.evaluate(()=>whole),0)
  const active=await player.evaluate(el=>el.currentSrc)
  await page.evaluate(()=>{lockMovie();return finishMovie()})
  assert.equal((await probe('bytes=0-7','GET',page,active)).status,404)
  assert.equal(await page.evaluate(()=>routeMedia()),null)
  assert.deepEqual(errors,[])
  console.log('MP4 co64, lecture et reprise à 63 s, isolation et révocation OK',size,'octets,',reads.length,'blocs')
  await context.close()

  const fallback=await browser.newPage({serviceWorkers:'block'})
  await fallback.goto(base)
  await fallback.evaluate(async encoded=>{
    const {preview}=await import('./viewer.js')
    const entry={id:'webm',name:'film.webm',size:5*1024**3}
    const data=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
    const session={access:'reader',preferences:{},entries:[entry],async *chunks(id,start,{signal}){
      if(start!==0 || id!==entry.id) throw new Error('Début du flux incorrect')
      yield data
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
    }}
    await preview(session,entry)
  },clip('film.webm',5).toString('base64'))
  await fallback.waitForFunction(()=>{const v=document.querySelector('video');return v?.currentSrc.startsWith('blob:') && v.readyState>=2},null,{timeout:10000})
  await fallback.click('#viewer-close')
  console.log('Repli MediaSource WebM sans service worker OK')
}finally{
  await browser?.close()
  rmSync(dir,{recursive:true})
}
