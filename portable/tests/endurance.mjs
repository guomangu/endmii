import {execFileSync} from 'node:child_process'
import {parseDirectShare} from '../link-origin.js'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {randomId} from '../crypto.js'
import {bucket,objects,unexpected} from './mock-s3.mjs'

const app='https://app.example.org/portable/',web='https://share.example.org/'
const fields={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',
  accessKey:'example-access',secretKey:randomId(),password:randomId()}

const mode=process.argv[2]??'short'
assert.ok(['short','expiry','audio','playlist','playlist-short'].includes(mode))
const long=mode==='audio',expiry=mode==='expiry'
const seconds=long?7380:expiry?90:30
const phrase=randomId(),name=long?'son.mp3':'son.wav'
function sample(){
  if(long) return execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=8000',
    '-t',String(seconds),'-c:a','libmp3lame','-b:a','8k','-f','mp3','pipe:1'],{maxBuffer:12*1024*1024})
  const n=8000*seconds,b=Buffer.alloc(44+n)
  for(const [i,t] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) b.write(t,i)
  for(const [i,v] of [[4,36+n],[16,16],[24,8000],[28,8000],[40,n]]) b.writeUInt32LE(v,i)
  for(const [i,v] of [[20,1],[22,1],[32,1],[34,8]]) b.writeUInt16LE(v,i)
  for(let i=44;i<b.length;i++) b[i]=128+8*Math.sin(i*Math.PI/10)
  return b
}
let phase='initialisation',manifest,key,reads=0,downloads=0
async function intercept(route,guest){
  const req=route.request(),url=new URL(req.url()),method=req.method()
  if(method==='GET' && req.url().startsWith(app)){
    const file=req.url().slice(app.length)||'index.html'
    assert.match(file,/^[a-z0-9-]+\.(js|css|html|webmanifest|png)$/)
    const types={js:'text/javascript',css:'text/css',html:'text/html',webmanifest:'application/manifest+json',png:'image/png'}
    return route.fulfill({contentType:types[file.split('.').pop()],body:await readFile(new URL('../'+file,import.meta.url))})
  }
  // No GUUU API, link website, or other network endpoint.
  assert.equal(url.origin,fields.url)
  const reply=(status,body='')=>route.fulfill({status,body,headers:{
    'access-control-allow-origin':new URL(app).origin,'access-control-expose-headers':'ETag',etag:'"fixture"'}})
  if(guest || url.searchParams.has('X-Amz-Signature')){
    assert.equal(method,'GET')
    assert.ok(!req.headers().authorization && !req.headers().referer && !req.headers().cookie)
    assert.match(url.searchParams.get('X-Amz-Signature'),/^[a-f0-9]{64}$/)
    if(url.pathname===key){
      reads++
      return manifest?reply(200,manifest):reply(404)
    }
    assert.ok(url.pathname.includes('/data/'))
    downloads++
  }else if(url.pathname.includes('/shares/')){
    assert.match(url.pathname,/^\/guuu-portable-v1\/[a-f0-9]{64}\/shares\/[a-f0-9]{64}\/manifest$/)
    assert.ok(req.headers().authorization)
    if(method==='PUT'){
      assert.ok(!manifest)
      assert.equal(req.headers()['if-none-match'],'*')
      key=url.pathname
      manifest=req.postDataBuffer()
      for(const value of [phrase,fields.password,fields.secretKey,name,'Archives']) assert.ok(!manifest.includes(value))
      return reply(200)
    }
    assert.fail('unexpected write')
  }else if(url.searchParams.get('max-keys')==='1'){
    return reply(403,'<Error><Code>AccessDenied</Code></Error>')
  }
  return bucket(route,fields.url,objects)
}
const browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required','--host-resolver-rules=MAP * ~NOTFOUND']})
async function device(guest){
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:guest?390:1440,height:840}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',()=>unexpected.push('script'))
  await page.route('**/*',route=>intercept(route,guest).catch(()=>{unexpected.push('requête');return route.abort()}))
  await page.goto(app)
  return page
}
try{
  console.log(mode,browser.version(),new Date().toISOString())
  if(mode.startsWith('playlist')) await playlist(await device(false))
  else await share()
  assert.deepEqual(unexpected,[])
  console.log('ENDURANCE_OK',mode)
}catch(error){
  console.error(phase,error.name,error.stack?.split('\n').filter(l=>l.includes('endurance.mjs:')).map(l=>l.split('endurance.mjs:').pop()))
  process.exitCode=1
}finally{await browser.close()}

async function share(){
  const content=sample()
  const owner=await device(false),guest=await device(true)
  await owner.click('#link-origin-access')
  await owner.fill('#link-origin',web)
  assert.ok(await owner.isHidden('#link-relay'))
  owner.once('dialog',d=>d.accept())
  await owner.click('#link-origin-save')
  await owner.click('#link-origin-close')
  async function connect(){
    for(const [id,value] of Object.entries(fields)) await owner.fill('#'+id,value)
    await owner.click('#connect')
  }
  phase='création locale'
  await owner.selectOption('#mode','create')
  await connect()
  await owner.check('#ack')
  await owner.click('#continue')
  phase='partage de dossier'
  await owner.click('#import-toggle')
  await owner.click('#mkdir')
  await owner.fill('#folder-name','Archives')
  await owner.click('#new-folder .primary')
  await owner.locator('.entry .open').filter({hasText:'Archives'}).click()
  if(!await owner.isVisible('#upload-files')) await owner.click('#import-toggle')
  const chooser=owner.waitForEvent('filechooser')
  await owner.click('#upload-files')
  await (await chooser).setFiles({name,mimeType:long?'audio/mpeg':'audio/wav',buffer:content})
  await owner.locator('.entry').filter({hasText:name}).waitFor()
  await owner.click('#crumbs button')
  await owner.click('#select-files')
  await owner.check('.select-entry')
  await owner.click('#share-selection')
  assert.ok(!await owner.isChecked('#link-relay-mode'))
  assert.ok(await owner.isDisabled('#link-ttl option[value=permanent]'))
  await owner.selectOption('#link-ttl','custom')
  await owner.fill('#link-custom',expiry?'1':'180')
  await owner.fill('#link-phrase',phrase)
  await owner.click('#link-create')
  await owner.waitForSelector('#link-qr')
  const link=await owner.inputValue('#link-url')
  assert.ok(manifest && link.startsWith(web+'#link=s3.'))
  assert.ok(!link.includes(fields.secretKey) && !link.includes(phrase))

  const {descriptor}=await parseDirectShare(new URL(link).hash,web)
  assert.equal(descriptor.ttl,expiry?60:10800)
  await owner.click('#link-close')
  if(await owner.getAttribute('#select-files','aria-pressed')==='true') await owner.click('#select-files')
  await owner.locator('.entry .open').filter({hasText:'Archives'}).click()
  async function paste(allow){
    await guest.fill('#paste-link-url',link)
    let verified=false
    guest.once('dialog',d=>{
      verified=d.message().includes(fields.url)
      return allow?d.accept():d.dismiss()
    })
    await guest.click('#paste-link-open')
    assert.ok(verified)
  }
  phase='accès invité'
  await guest.click('#open-link-access')
  await paste(false)
  await paste(true)
  await guest.waitForSelector('#guest-phrase')
  assert.equal(reads,0)
  await guest.fill('#guest-phrase',phrase)
  await guest.click('#guest-open')
  await guest.locator('.guest-folder').filter({hasText:'Archives'}).click()
  assert.equal(reads,1)
  assert.equal(downloads,0)

  phase='lecture autorisée'
  await guest.click('#guest-play')

  if(expiry){
    const a=guest.locator('dialog.guuu-viewer audio')
    await a.evaluate(async el=>{window.audioRef=el;await el.play()})
    const end=descriptor.issued+descriptor.ttl*1000
    console.log('playing',end-Date.now())
    await guest.waitForTimeout(Math.max(0,end-Date.now()-3200))
    const before=await a.evaluate(el=>[el.currentTime,el.paused])
    console.log('before',before,Date.now()-end)
    assert.ok(before[0]>35 && !before[1])
    await guest.locator('#guest-status').filter({hasText:'Partage expiré'}).waitFor()
    await guest.waitForFunction(()=>window.audioRef.paused&&!window.audioRef.isConnected)
    console.log('expired',Date.now()-end,downloads)
    assert.ok(await guest.isHidden('#guest-library'))
    return
  }
  await owner.locator('.entry').filter({hasText:name}).locator('.open').click()
  const players=[owner,guest].map(p=>p.locator('dialog.guuu-viewer audio'))
  for(const a of players) {
    await a.waitFor()
    await a.evaluate(async el=>{
      window.incidents={pause:0,error:0,waiting:0}
      for(const type of Object.keys(incidents))el.addEventListener(type,()=>incidents[type]++)
      await el.play()
    })
  }
  await owner.getByRole('button',{name:'Réduire le lecteur',exact:true}).click()
  await owner.locator('dialog.mini audio').waitFor()
  assert.ok(downloads>0)
  const start=performance.now()
  let previous=[0,0]
  while(Math.min(...previous)<(long?7210:4)){
    await delay(long?30000:1000)
    const elapsed=Math.round((performance.now()-start)/1000)
    const stats=await Promise.all(players.map(a=>a.evaluate(el=>({position:el.currentTime,duration:el.duration,playing:!el.paused,hidden:document.hidden,...incidents}))))
    console.log(elapsed,JSON.stringify(stats),reads,downloads)
    for(const [i,state] of stats.entries()){
      assert.equal(state.playing,true)
      assert.ok(state.duration>seconds-1)
      assert.ok(state.position>previous[i])
      assert.ok(elapsed-state.position<30)
      assert.equal(state.pause+state.error,0)
      previous[i]=state.position
    }
    assert.deepEqual(unexpected,[])
  }
  await owner.getByRole('button',{name:'Restaurer le lecteur',exact:true}).click()
  for(const [i,a] of players.entries()){
    const current=await a.evaluate(el=>el.paused?-1:el.currentTime)
    assert.ok(current>=previous[i] && current-previous[i]<5)
  }
  if(mode==='short') await visibility(owner,players[0])
  for(const [i,p] of [owner,guest].entries()){
    const audio=mode==='short'?await players[i].elementHandle():null
    if(audio) await audio.evaluate(el=>{
      const source=el.currentSrc
      if(!source.startsWith('blob:') || el.src!==source || el.paused) throw Error('Source audio inattendue')
      const revoke=URL.revokeObjectURL
      let revoked=false
      URL.revokeObjectURL=function(url){
        revoke.call(URL,url)
        if(url===source) revoked=true
      }
      window.audioReleased=()=>{
        // Chromium may retain the last selected URL as historical text.
        if(!revoked || el.isConnected || !el.paused || el.hasAttribute('src') ||
            el.srcObject || el.querySelector('source') || ![el.NETWORK_EMPTY,el.NETWORK_NO_SOURCE].includes(el.networkState) ||
            el.readyState!==el.HAVE_NOTHING || (el.currentSrc && el.currentSrc!==source)) return false
        URL.revokeObjectURL=revoke
        return true
      }
    })
    await p.locator('dialog.guuu-viewer').getByRole('button',{name:'Fermer',exact:true}).click()
    if(audio){
      await p.waitForFunction(()=>window.audioReleased())
      await p.evaluate(()=>{delete window.audioReleased})
      assert.equal(await players[i].count(),0)
      await audio.dispose()
    }
  }
}

async function visibility(page,player){
  const audio=await player.elementHandle()
  const button=name=>page.locator('dialog.guuu-viewer').getByRole('button',{name,exact:true})
  const cycles=async(count,paused)=>{
    const result=await audio.evaluate(async(el,{count,paused})=>{
      const start=el.currentTime
      let previous=start,events=0
      const original=Object.getOwnPropertyDescriptor(document,'hidden')
      try{
        for(let i=0;i<count;i++){
          for(const hidden of [true,false]){
            Object.defineProperty(document,'hidden',{configurable:true,value:hidden})
            document.dispatchEvent(new Event('visibilitychange'))
            events++
            await new Promise(resolve=>setTimeout(resolve,50))
            if(!el.isConnected || el.paused!==paused || el.currentTime<previous ||
               (paused && el.currentTime!==start)) throw Error('État audio inattendu')
            previous=el.currentTime
          }
        }
      }finally{
        if(original) Object.defineProperty(document,'hidden',original)
        else delete document.hidden
      }
      return {events,start,end:el.currentTime,...window.incidents}
    },{count,paused})
    assert.equal(result.events,count*2)
    assert.equal(result.error,0)
    assert.equal(result.pause,paused?1:0)
    if(!paused) assert.ok(result.end>result.start+1)
    console.log('visibility',result)
    return result.end
  }
  await cycles(20,false)
  await button('Pause').click()
  await button('Lecture').waitFor()
  const stopped=await cycles(1,true)
  await button('Lecture').click()
  await button('Pause').waitFor()
  await page.waitForFunction(({el,time})=>el.isConnected && !el.paused &&
    el.currentTime>time+0.25,{el:audio,time:stopped})
  assert.ok(await audio.evaluate((el,time)=>window.incidents.pause===1 &&
    window.incidents.error===0 && el.currentTime>time,stopped))
  await audio.dispose()
}

async function playlist(page){
  phase='playlist'
  const full=mode==='playlist',period=full?300:3,target=full?14400:8
  await page.evaluate(async period=>{
   const {preview}=await import('./viewer.js')
   const n=8000*period,b=new Uint8Array(44+n),v=new DataView(b.buffer)
   for(const [i,t] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) b.set(new TextEncoder().encode(t),i)
   for(const [i,x] of [[4,36+n],[16,16],[24,8000],[28,8000],[40,n]])v.setUint32(i,x,true)
   for(const [i,x] of [[20,1],[22,1],[32,1],[34,8]])v.setUint16(i,x,true)
   for(let i=44;i<b.length;i++)b[i]=128+8*Math.sin(i*Math.PI/10)
   const wav=new Blob([b],{type:'audio/wav'})
   const entries=Array.from({length:50},(_,i)=>({id:String(i),name:'p'+String(i).padStart(2,'0')+'.wav',size:wav.size}))
   window.stats={ended:0,overlap:0,errors:0}
   const all=new Set()
   document.addEventListener('playing',e=>{if([...all].some(a=>a!==e.target&&!a.paused))stats.overlap++;all.add(e.target)},true)
   document.addEventListener('ended',e=>{stats.ended++;all.delete(e.target)},true)
   document.addEventListener('error',e=>{if(e.target instanceof HTMLMediaElement)stats.errors++},true)
   await preview({entries,preferences:{},access:'reader',expires:Date.now()+18000000,read:()=>wav},entries[0])
  },period)
  const dialog=page.locator('dialog.guuu-viewer')
  await dialog.locator('audio').evaluate(a=>a.play())
  await dialog.getByRole('button',{name:'Réduire le lecteur'}).click()
  const start=performance.now()
  let last=0,restored=false
  while(last<target){
   await delay(full?15000:500)
   const elapsed=(performance.now()-start)/1000
   const sample=await page.evaluate(()=>{
   const a=document.querySelector('dialog.guuu-viewer audio')
   return {...stats,time:a?.currentTime,mini:!!document.querySelector('dialog.mini'),title:document.querySelector('.guuu-viewer h2')?.textContent}
   })
   console.log(Math.round(elapsed),JSON.stringify(sample))
   assert.equal(sample.overlap+sample.errors,0)
   assert.ok(elapsed<target+(full?90:10))
   if(sample.time==null || sample.time>=period) continue
   assert.equal(sample.title,'p'+String(sample.ended).padStart(2,'0')+'.wav')
   const progress=sample.ended*period+sample.time
   assert.ok(progress>last && elapsed-progress<(full?60:5))
   assert.equal(sample.mini,!restored)
   if(!restored && progress>=target/2 && sample.time<period-1){
   const original=await dialog.locator('audio').elementHandle()
   await dialog.getByRole('button',{name:'Restaurer le lecteur'}).click()
   assert.ok(await original.evaluate(a=>a.isConnected&&!a.paused))
   restored=true
   }
   last=progress
  }
  assert.ok(restored)
}
