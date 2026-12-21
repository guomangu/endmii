import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'

for(const mode of ['web','fedora','wrong','mkv','avi','webm']) test(mode+' · appairage et lecture par plages authentifiées',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'guuu-mp4-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const multi=['mkv','avi','webm'].includes(mode)
  const file=join(dir,'film.'+(multi?mode:'mp4'))
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=15','-f','lavfi','-i','sine=frequency=440','-t','45','-c:v',...(mode==='webm'?['libvpx-vp9','-deadline','realtime','-cpu-used','8','-g','15','-c:a','libopus']:mode==='avi'?['mpeg4','-g','15','-c:a','libmp3lame']:['libx264','-preset','ultrafast','-g','15','-c:a','aac']),file])
  const movie=await readFile(file)
  // A sparse 64-bit free box puts the real movie index beyond 5 GiB without
  // allocating or transporting the padding. Sample offsets remain unchanged.
  const gap=multi?0:5*1024**3, moov=multi?movie.length:movie.lastIndexOf('moov')-4
  assert.ok(moov>0)
  const free=Buffer.alloc(16)
  free.writeUInt32BE(1)
  free.write('free',4)
  free.writeBigUInt64BE(BigInt(gap),8)
  const browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('console',m=>{if(m.type()==='error')console.log(m.text())})
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()), name=url.pathname.slice(1)
    if(url.hostname==='vault.test' && !name) return route.fulfill({contentType:'text/html',body:'<meta name="guuu-cast-origin" content="https://sender.test"><dialog open><div></div></dialog>'})
    if(name==='sender.html') return route.fulfill({contentType:'text/html',body:(await readFile('web/cast/sender.html','utf8')).split('<script')[0]+'<video muted></video><main hidden><canvas></canvas><strong></strong></main>'})
    if(name==='film') {
      const [start,end]=url.search.slice(1).split(',').map(Number)
      assert.ok(end-start<=262144)
      const body=Buffer.alloc(end-start)
      for(const [at,data] of [[0,movie.subarray(0,moov)],[moov,free],[moov+gap,movie.subarray(moov)]]){
        if(end>at && start<at+data.length) data.copy(body,Math.max(0,at-start),Math.max(0,start-at),Math.min(data.length,end-at))
      }
      return route.fulfill({body})
    }
    const files={'cast-range.js':'portable/cast-range.js','avi.js':'portable/avi.js','play-queue.js':'portable/play-queue.js','decoders.js':'portable/decoders.js','cast-camera.js':'portable/cast-camera.js','cast-channel.js':'portable/cast-channel.js','qr.js':'portable/qr.js','cast-web.js':'portable/cast-web.js','remux.js':'portable/remux.js','mediabunny.min.mjs':'ui/node_modules/mediabunny/dist/bundles/mediabunny.min.mjs','receiver.js':'web/cast/receiver.js'}
    if(mode==='fedora' && name==='receiver.js') return route.fulfill({
      body:await readFile(files[name],'utf8')+'\nwindow.testRead=readRange',
      contentType:'text/javascript'
    })
    if(!files[name]) return route.abort()
    await route.fulfill({path:files[name],contentType:'text/javascript'})
  })
  await page.goto('https://vault.test/')
  await page.evaluate(async ({size,mode})=>{
    const {installWebSender,startSecureCast}=await import('/cast-web.js')
    window.blocks=[]
    window.capture=[]
    window.BarcodeDetector=class {}
    navigator.mediaDevices.getUserMedia=async options=>{
      capture.push(options)
      throw new DOMException('Denied','NotAllowedError')
    }
    window.controller=new AbortController()
    const media={size,async readRange(start,length,signal){
      if(mode==='fedora' && start===123 && length===7){
        window.stalled=true
        return new Promise((_,reject)=>signal.addEventListener('abort',()=>{
          window.cancelled=true
          reject(signal.reason)
        },{once:true}))
      }
      blocks.push([start,length])
      return new Uint8Array(await (await fetch('/film?'+start+','+(start+length))).arrayBuffer())
    }}
    const controls=document.querySelector('div')
    const report=text=>{window.report=text}
    if(mode==='fedora'){
      document.body.insertAdjacentHTML('beforeend','<video muted></video><main hidden><canvas></canvas><strong></strong></main>')
      window.launch=()=>startSecureCast(controls,media,controller.signal,report,{route:'device'})
    }else{
      installWebSender(controls,media,controller.signal,report)
      document.querySelector('button').click()
    }
  },{size:movie.length+gap,mode})
  const frame=mode==='fedora'?page.mainFrame():await (await page.waitForSelector('iframe')).contentFrame()
  if(mode!=='fedora') await frame.waitForSelector('#pick')
  await frame.evaluate(async native=>{
    let down,up
    window.framesSeen=[]
    function inspect(packet){
      if(JSON.stringify(packet).length>60000) throw Error()
      framesSeen.push(Object.keys(packet).sort().join(','))
    }
    const session={
      addMessageListener(_,cb){up=cb},endSession(){window.stopped=true},
      async sendMessage(ns,data){
        inspect(data)
        down({senderId:'mock',data})
      }
    }
    const ctx={canDisplayType(type,codec,width,height){
      if(type!=='video/mp4'||!codec||width!==320||height!==180) throw Error('profil vidéo')
      return true
    },addEventListener(){},start(){},stop(){},
      addCustomMessageListener(_,cb){down=cb},sendCustomMessage(ns,owner,msg){
        inspect(msg)
        if(native) window.guuuSecureMessage?.(msg.id,msg)
        else up(ns,JSON.stringify(msg))
      }}
    window.cast={framework:{CastReceiverContext:{getInstance:()=>ctx},system:{EventType:{},MessageType:{}},
      CastContext:{getInstance:()=>({setOptions(){},async requestSession(){},getCurrentSession:()=>session})}}}
    window.chrome??={}
    window.chrome.cast={AutoJoinPolicy:{PAGE_SCOPED:'page'}}
    await import('/receiver.js')
    if(native){
      window.guuuCast=async(op,p)=>{
        if(op==='secure-open' && p.route==='device') return true
        if(op==='secure-close'){window.closedTV=true;return true}
        if(op!=='secure-send') throw Error('Forbidden bridge operation')
        await session.sendMessage('cast',p.message)
      }
      window.launch()
    }
  },mode==='fedora')
  if(mode!=='fedora'){
    await frame.addScriptTag({content:(await readFile('web/cast/sender.js','utf8')).replace('vault.invalid','vault.test').replace('REPLACE_ME','1234ABCD')})
    await frame.evaluate(()=>window.__onGCastApiAvailable(true))
    await frame.click('#pick')
  }
  try{
    await page.waitForSelector('[data-tv-code]',{timeout:5000})
    assert.equal(await page.evaluate(()=>blocks.length),0)
    assert.deepEqual(await page.evaluate(()=>capture),[])
    if(mode==='web'){
      await page.getByText('Scanner le QR de la TV').click()
      assert.deepEqual(await page.evaluate(()=>capture),[{audio:false,video:{facingMode:'environment'}}])
    }
    const code=await frame.textContent('strong')
    await page.fill('[data-tv-code]',mode==='wrong'?'0'.repeat(32):code)
    await page.getByText('Associer et diffuser',{exact:true}).click()
    if(mode==='wrong'){
      await page.waitForSelector('iframe',{state:'detached',timeout:5000})
      assert.equal(await page.evaluate(()=>blocks.length),0)
      return
    }
    await frame.waitForFunction(()=>document.querySelector('video').currentTime>0.3,null,{timeout:15000,polling:100})
    assert.match(await page.evaluate(()=>window.report),/320×180/)
    await page.getByText('Pause TV',{exact:true}).click()
    await page.fill('input[type=number]','36')
    await page.getByText('Aller à',{exact:true}).click()
    await page.getByText('Reprendre TV',{exact:true}).click()
    await frame.waitForFunction(()=>document.querySelector('video').currentTime>36.2,null,{timeout:10000,polling:100})
    assert.ok(await frame.evaluate(()=>{
      const video=document.querySelector('video')
      return video.webkitAudioDecodedByteCount>0 && video.webkitVideoDecodedByteCount>0
    }), 'audio et vidéo décodés')
    if(mode==='fedora'){
      // Suspend a real request and verify cancellation crosses the channel.
      await page.evaluate(()=>{
        window.job=new AbortController()
        window.result=testRead(123,7,job.signal).catch(e=>e.name)
      })
      await page.waitForFunction(()=>window.stalled,null,{timeout:5000})
      await page.evaluate(()=>job.abort())
      await page.waitForFunction(()=>window.cancelled,null,{timeout:3000})
      assert.equal(await page.evaluate(()=>window.result),'AbortError')
      assert.equal(await page.evaluate(async()=>new TextDecoder().decode(
        await testRead(4,4,new AbortController().signal))),'ftyp')
    }
    const blocks=await page.evaluate(()=>window.blocks)
    assert.ok(blocks.length>1 && blocks.every(([,n])=>n<=262144))
    assert.ok(blocks.some(([offset])=>offset>=gap))
    assert.deepEqual(errors,[])
    assert.ok(await frame.evaluate(()=>framesSeen.every(s=>['id,type','data,id,n,type'].includes(s))))
    assert.equal(await frame.textContent('strong'),'')
    await page.evaluate(()=>controller.abort())
    if(mode==='fedora') assert.ok(await page.evaluate(()=>window.closedTV))
    else await page.waitForSelector('iframe',{state:'detached'})
  }catch(e){console.error(errors,await page.evaluate(()=>[window.report,window.blocks.slice(-5)]));throw e}
})
