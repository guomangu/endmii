import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const base='http://127.0.0.1:1420/portable/'
const dir=mkdtempSync(fileURLToPath(new URL('./fixture-',import.meta.url)))
let browser
try{
  const path=dir+'/langues.mp4'
  const source=input=>['-f','lavfi','-i',input]
  execFileSync('ffmpeg',['-v','error',...source('color=blue:s=320x180:r=10:d=30'),
    ...source('sine=f=440:r=48000:d=30'),...source('sine=f=880:r=48000:d=30'),
    '-map','0:v','-map','1:a','-map','2:a','-metadata:s:a:0','language=eng','-metadata:s:a:1','language=fra',
    '-disposition:a:0','default','-disposition:a:1','0','-c:v','libvpx-vp9','-g','10','-deadline','realtime',
    '-threads','1','-c:a','libopus','-b:a','32k','-movflags','+faststart',path])
  const data=readFileSync(path).toString('base64')
  browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required',
    '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  for(const large of [false,true]){
    const page=await browser.newPage({viewport:{width:large?1440:320,height:800}})
    page.setDefaultTimeout(15000)
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.goto(base)
    await page.evaluate(async({data,large})=>{
      const {preview,closeViewer}=await import('./viewer.js')
      const original=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
      const size=large?300*1024**2:original.length
      // Extend the small file with a sparse trailing free box for Range playback.
      const bytes=new Uint8Array(original.length+(large?8:0))
      bytes.set(original)
      if(large){
        new DataView(bytes.buffer).setUint32(original.length,size-original.length)
        bytes.set(new TextEncoder().encode('free'),original.length+4)
      }
      const entry={id:'film',name:'langues.mp4',size,resume:0}
      const source=new Blob([original],{type:'video/mp4'})
      const session={
        access:'reader',preferences:{audio:large?'fr-FR':''},entries:[entry],signal:new AbortController().signal,
        read(){if(large) throw new Error('Lecture intégrale interdite');return source},
        async *chunks(id,index,{signal}){
          signal.throwIfAborted()
          const part=4*1024**2,start=index*part
          if(id!==entry.id || !Number.isInteger(index) || index<0 || start>=size) throw new Error('Bloc invalide')
          const block=new Uint8Array(Math.min(part,size-start))
          if(!start) block.set(bytes)
          yield block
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
        if(!video || video.paused || video.seeking) return 0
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
        const blob=new Uint8Array(await source.arrayBuffer())
        return original.every((v,i)=>blob[i]===v && bytes[i]===v)
      }
      await context.resume()
      await preview(session,entry)
    },{data,large})
    const video=page.locator('dialog video')
    const audio=page.locator('select[data-track=audio]')
    const hear=hz=>page.waitForFunction(hz=>Math.abs(window.tone()-hz)<20,hz)
    const initial=large?1:0
    await hear(initial?880:440)
    const labels=await audio.locator('option').allTextContents()
    assert.equal(labels.length,2)
    assert.match(labels[0],/anglais/i)
    assert.match(labels[1],/français/i)
    assert.equal(await audio.evaluate(el=>el.selectedIndex),initial)
    assert.equal(await video.evaluate(v=>v.currentSrc.includes('/__media/')),large)
    await video.evaluate(v=>{v.pause();v.currentTime=9})
    await page.waitForFunction(()=>!document.querySelector('dialog video').seeking)
    const change=async(index,paused)=>{
      const before=await video.evaluate(v=>[v.currentTime,v.currentSrc])
      await audio.selectOption({index})
      await page.waitForFunction(([time,src,paused])=>{
        const v=document.querySelector('dialog video')
        return v.currentSrc!==src && v.readyState>=2 && !v.seeking && v.paused===paused &&
          Math.abs(v.currentTime-time)<(paused?0.25:2)
      },[...before,paused])
      assert.equal(await audio.evaluate(el=>el.selectedIndex),index)
    }
    await change(1-initial,true)
    await video.evaluate(v=>v.play())
    await hear(initial?440:880)
    await change(initial,false)
    await hear(initial?880:440)
    assert.ok(await page.evaluate(()=>window.finish()))
    assert.deepEqual(errors,[])
    await page.close()
    console.log('MP4 '+(large?'Range':'Blob')+' · '+(initial?'880 → 440 → 880':'440 → 880 → 440')+' Hz, pause, lecture et position OK')
  }
}finally{
  await browser?.close()
  rmSync(dir,{recursive:true})
}
