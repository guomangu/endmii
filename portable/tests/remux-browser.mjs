import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const base='http://127.0.0.1:1420/portable/'
const dir=mkdtempSync(fileURLToPath(new URL('./fixture-',import.meta.url)))
const source=input=>['-f','lavfi','-i',input]
const gap=2**31
// Two white rectangles at 1–8 and 10–17 s. PGS timing uses a 90 kHz clock.
function graphics(path){
  execFileSync('python3',['-c',`
from struct import pack
import sys
with open(sys.argv[1],"wb") as out:
    def seg(time,kind,data=b''):
        out.write(b'PG'+pack('>IIBH',time*90000,0,kind,len(data))+data)
    for i,t in enumerate((1,10)):
        seg(t,22,pack('>HHBHBBBBHBBHH',320,180,0x10,2*i,128,0,0,1,0,0,0,110,120))
        seg(t,23,pack('>BBHHHH',1,0,110,120,100,24))
        seg(t,20,bytes([0,0,1,235,128,128,255]))
        data=bytes([0,0xc0,100,1,0,0])*24
        seg(t,21,bytes([0,0,0,192])+(len(data)+4).to_bytes(3,'big')+pack('>HH',100,24)+data)
        seg(t,128)
        seg(t+7,22,pack('>HHBHBBBB',320,180,0x10,2*i+1,0,0,0,0))
        seg(t+7,128)
`,path])
}
function fixture(avi,h264,extra=false){
  const name=(extra?'codecs':'film')+(avi?'.avi':'.mkv')
  const path=dir+'/'+name
  const subtitle=dir+'/film.srt'
  writeFileSync(subtitle,'1\n00:00:00,100 --> 00:00:12,000\nBonjour\n\n2\n00:00:12,000 --> 00:00:23,800\nBonsoir\n')
  const codec=h264?['-c:v','libx264','-preset','ultrafast','-profile:v','baseline','-c:a','aac']:
    ['-c:v','libvpx-vp9','-deadline','realtime','-c:a','libopus']
  const sup=dir+'/test.sup'
  if(extra && !avi) graphics(sup)
  const advanced=avi?['-c:v','libxvid','-vtag','XVID','-bf','0','-g','10','-c:a','libmp3lame']:[
    ...source('sine=f=880:r=48000:d=24'),...source('sine=f=660:r=48000:d=24'),'-i',sup,
    '-map','0:v','-map','1:a','-map','2:a','-map','3:a','-map','4:s',
    '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=fra','-metadata:s:a:2','language=spa',
    '-metadata:s:s:0','language=fra','-disposition:a:0','default','-disposition:a:1','0','-disposition:a:2','0',
    ...codec.slice(0,-2),'-g','10','-strict','-2','-c:a:0','dca','-b:a:0','384k','-c:a:1','ac3','-b:a:1','96k',
    '-c:a:2','eac3','-b:a:2','96k','-c:s','copy']
  const long=!extra && !avi
  const duration=long?40:24
  const [width,height]=avi&&extra?[960,540]:[320,180]
  // A change of colour proves the decoded image progresses with the clock.
  const sourcePattern='color=blue:s='+width+'x'+height+':r=10:d='+duration+','+
    "drawbox=x=0:y=0:w=128:h=64:color=red:t=fill:enable='gte(t,10)',"+
    'drawbox=x=16:y=80:w=64:h=32:color=black:t=fill,'+
    Array.from({length:8},(_,i)=>'drawbox=x='+(16+i*8)+':y=80:w=4:h=32:color=white:t=fill').join(',')
  execFileSync('ffmpeg',['-v','error',...source(sourcePattern),
    ...source('sine=f=440:r=48000:d='+duration),
    ...(extra?advanced:avi?['-c:v','mjpeg','-c:a','pcm_s16le']:[
      ...source('sine=f=880:r=48000:d='+duration),'-i',subtitle,'-map','0:v','-map','1:a','-map','2:a','-map','3:s',
      '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=fra','-metadata:s:s:0','language=fra',
      '-disposition:a:0','default','-disposition:a:1','0',...codec,...(process.argv.includes('--ac3')?['-c:a:0','ac3','-ac:a:0','6','-b:a:0','192k']:[]),'-c:s','srt','-g','330','-force_key_frames','5,36',...(h264?['-sc_threshold','0']:[])]),
    '-threads','1',path])
  if(extra){
    const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name','-of','json',path]))
    assert.deepEqual(streams.map(s=>s.codec_name),avi?['mpeg4','mp3']:
      [h264?'h264':'vp9','dts','ac3','eac3','hdmv_pgs_subtitle'])
  }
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
  return {name,width,height,data:bytes.toString('base64'),size:bytes.length+(avi?0:gap),avi}
}

if(process.argv.includes('--webkit-sample')){
  try{process.stdout.write(JSON.stringify(fixture(process.argv.includes('--avi'),true,process.argv.includes('--extra'))))}
  finally{rmSync(dir,{recursive:true})}
}else{
let browser
try{
  browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required',
    '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  for(const extra of [false,true]) for(const avi of [false,true]){
    const page=await browser.newPage({viewport:{width:avi?1440:320,height:800}})
    page.setDefaultTimeout(20000)
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    const h264=await page.evaluate(()=>MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'))
    const sample=fixture(avi,h264,extra)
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
    async function seek(seconds,via){
      await video.evaluate((v,{target,via})=>{
        if(via===undefined){
          v.currentTime=target
          return
        }
        // Interrupt the first seek in the browser, without a Playwright round trip.
        v.addEventListener('seeking',()=>{v.dataset.interrupted='yes';v.currentTime=target},{once:true})
        v.currentTime=via
      },{target:seconds,via})
      await page.waitForFunction(target=>{
        const v=document.querySelector('dialog video')
        return !v.seeking && v.currentTime>target && v.currentTime<target+4 && v.readyState>=2
      },seconds)
      if(via!==undefined) assert.equal(await video.getAttribute('data-interrupted'),'yes')
      await hear(440)
    }
    await hear(440)
    const time=await video.evaluate(async(v,shape)=>{
      const {continuous}=await import('./tests/remux-probe.mjs')
      return continuous(v,shape)
    },{width:sample.width,height:sample.height})
    console.log(sample.name,'progression',time.toFixed(2),sample.width,sample.height)
    const subtitle=page.locator('select[data-track=subtitle]')
    if(extra && !avi){
      await subtitle.selectOption('0')
      // PGS can draw immediately on seeking, before the new audio stream is ready.
      await seek(3)
      await page.waitForFunction(()=>{
        const canvas=document.querySelector('dialog canvas.guuu-pgs')
        if(!canvas || !canvas.offsetWidth || !canvas.offsetHeight) return false
        const pixel=canvas.getContext('2d').getImageData(50,12,1,1).data
        return pixel.every(value=>value>220)
      })
      await subtitle.selectOption('-1')
      await page.locator('dialog canvas.guuu-pgs').waitFor({state:'detached'})
    }
    await seek(14,extra && !avi ? 8 : undefined)
    if(!avi){
      const audio=page.locator('select[data-track=audio]')
      assert.equal(await audio.locator('option').count(),extra?3:2)
      const position=await video.evaluate(v=>v.currentTime)
      await audio.selectOption({index:1})
      await hear(880)
      assert.ok(Math.abs(await video.evaluate(v=>v.currentTime)-position)<4)
      if(extra){
        await audio.selectOption({index:2})
        await hear(660)
      }else{
        await subtitle.selectOption('0')
        await page.waitForFunction(()=>[...document.querySelector('dialog video').textTracks]
          .some(t=>t.mode==='showing' && [...(t.activeCues||[])].some(c=>c.text==='Bonsoir')))
        await subtitle.selectOption('-1')
        assert.ok(await video.evaluate(v=>[...v.textTracks].every(t=>t.mode!=='showing')))
      }
    }
    const {reads,whole}=await page.evaluate(()=>window.finish())
    if(!avi) assert.ok(!whole && reads>0 && reads<=48)
    assert.deepEqual(errors,[])
    const sound=extra?'DTS AC3 EAC3 PGS':h264?'AAC SRT':'Opus SRT'
    const label=avi?(extra?'AVI Xvid MP3':'AVI MJPEG PCM'):'MKV 2 Gio '+(h264?'H264 ':'VP9 ')+sound
    console.log(label,'· lecture et déplacement OK')
    await page.close()
  }
}finally{
  await browser?.close()
  rmSync(dir,{recursive:true})
}
}
