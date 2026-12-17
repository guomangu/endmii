import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const base='http://127.0.0.1:1420/portable/'
const dir=mkdtempSync(fileURLToPath(new URL('./fixture-',import.meta.url)))
const source=input=>['-f','lavfi','-i',input]
const gap=2**31
function fixture(avi,h264){
  const name=avi?'film.avi':'film.mkv'
  const path=dir+'/'+name
  const subtitle=dir+'/film.srt'
  writeFileSync(subtitle,'1\n00:00:00,100 --> 00:00:12,000\nBonjour\n\n2\n00:00:12,000 --> 00:00:23,800\nBonsoir\n')
  const codec=h264?['-c:v','libx264','-preset','ultrafast','-profile:v','baseline','-c:a','aac']:
    ['-c:v','libvpx-vp9','-deadline','realtime','-c:a','libopus']
  execFileSync('ffmpeg',['-v','error',...source('color=blue:s=320x180:r=10:d=24'),
    ...source('sine=f=440:r=48000:d=24'),
    ...(avi?['-c:v','mjpeg','-c:a','pcm_s16le']:[
      ...source('sine=f=880:r=48000:d=24'),'-i',subtitle,'-map','0:v','-map','1:a','-map','2:a','-map','3:s',
      '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=fra','-metadata:s:s:0','language=fra',
      '-disposition:a:0','default','-disposition:a:1','0',...codec,'-c:s','srt','-g','10']),
    '-threads','1',path])
  let bytes=readFileSync(path)
  if(!avi){
    // A trailing EBML Void preserves the original cluster and cue offsets.
    const segment=bytes.indexOf(Buffer.from('18538067','hex'))
    assert.ok(segment>0 && bytes[segment+4]===1)
    const header=Buffer.alloc(9)
    header[0]=0xec
    header.writeBigUInt64BE((1n<<56n)+BigInt(gap),1)
    bytes=Buffer.concat([bytes,header])
    bytes.writeBigUInt64BE((1n<<56n)+BigInt(bytes.length+gap-segment-12),segment+4)
  }
  assert.ok(bytes.length<4*1024**2)
  return {name,data:bytes.toString('base64'),size:bytes.length+(avi?0:gap),avi}
}

if(process.argv.includes('--webkit-sample')){
  try{process.stdout.write(JSON.stringify(fixture(false,true)))}
  finally{rmSync(dir,{recursive:true})}
}else{
let browser
try{
  browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required',
    '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  for(const avi of [false,true]){
    const page=await browser.newPage({viewport:{width:avi?1440:320,height:800}})
    page.setDefaultTimeout(20000)
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    const h264=await page.evaluate(()=>MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'))
    const sample=fixture(avi,h264)
    if(process.argv.includes('--fixtures')){
      console.log(sample.name,sample.size)
      await page.close()
      continue
    }
    await page.goto(base)
    await page.evaluate(async({data,size,name,avi})=>{
      const {preview,closeViewer}=await import('./viewer.js')
      const original=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
      const entry={id:'film',name,size,resume:0}
      let reads=0,whole=0
      const session={
        access:'reader',preferences:{},entries:[entry],signal:new AbortController().signal,
        read(){whole++;if(!avi) throw new Error('Lecture intégrale interdite');return new Blob([original])},
        async *chunks(id,index,{signal}={}){
          const part=4*1024**2
          if(id!==entry.id || !Number.isInteger(index) || index<0 || index*part>=size) throw new Error('Bloc invalide')
          for(let offset=index*part;offset<size;offset+=part){
            signal?.throwIfAborted()
            if(++reads>48) throw new Error('Trop de blocs lus')
            const block=new Uint8Array(Math.min(part,size-offset))
            if(!offset) block.set(original)
            yield block
          }
        }
      }
      const context=new AudioContext(),analyser=context.createAnalyser()
      analyser.fftSize=4096
      analyser.smoothingTimeConstant=0
      analyser.connect(context.destination)
      const spectrum=new Float32Array(analyser.frequencyBinCount)
      let player
      window.tone=()=>{
        const video=document.querySelector('dialog video')
        if(!video || video.paused || video.seeking || !video.videoWidth) return 0
        if(player!==video){
          player=video
          context.createMediaElementSource(video).connect(analyser)
        }
        analyser.getFloatFrequencyData(spectrum)
        const peak=Math.max(...spectrum)
        return peak < -60?0:spectrum.indexOf(peak)*context.sampleRate/analyser.fftSize
      }
      window.finish=async()=>{
        await closeViewer()
        await context.close()
        return {reads,whole}
      }
      await context.resume()
      await preview(session,entry)
    },sample)
    const video=page.locator('dialog video')
    const hear=hz=>page.waitForFunction(hz=>Math.abs(window.tone()-hz)<20,hz)
    await hear(440)
    assert.equal(await video.evaluate(v=>v.videoWidth),320)
    await video.evaluate(v=>{v.currentTime=14})
    await page.waitForFunction(()=>{
      const v=document.querySelector('dialog video')
      return !v.seeking && v.currentTime>14 && v.currentTime<18 && v.readyState>=2
    })
    await hear(440)
    if(!avi){
      const audio=page.locator('select[data-track=audio]')
      assert.equal(await audio.locator('option').count(),2)
      const position=await video.evaluate(v=>v.currentTime)
      await audio.selectOption({index:1})
      await hear(880)
      assert.ok(Math.abs(await video.evaluate(v=>v.currentTime)-position)<4)
      const subtitle=page.locator('select[data-track=subtitle]')
      await subtitle.selectOption('0')
      await page.waitForFunction(()=>[...document.querySelector('dialog video').textTracks]
        .some(t=>t.mode==='showing' && [...(t.activeCues||[])].some(c=>c.text==='Bonsoir')))
      await subtitle.selectOption('-1')
      assert.ok(await video.evaluate(v=>[...v.textTracks].every(t=>t.mode!=='showing')))
    }
    const {reads,whole}=await page.evaluate(()=>window.finish())
    if(!avi) assert.ok(!whole && reads>0 && reads<=48)
    assert.deepEqual(errors,[])
    console.log(avi?'AVI MJPEG PCM':'MKV 2 Gio '+(h264?'H264 AAC':'VP9 Opus')+' et SRT','· lecture et déplacement OK')
    await page.close()
  }
}finally{
  await browser?.close()
  rmSync(dir,{recursive:true})
}
}
