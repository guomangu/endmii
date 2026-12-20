import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'

test('Cast simulé, MP4 réel, trames chiffrées, lecture et saut',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'guuu-mp4-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'film.mp4')
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=15','-f','lavfi','-i','sine=frequency=440','-t','45','-c:v','libx264','-preset','ultrafast','-g','15','-c:a','aac',file])
  const movie=await readFile(file)
  const browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('console',m=>{if(m.type()==='error')console.log(m.text())})
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()), name=url.pathname.slice(1)
    if(url.hostname==='vault.test' && !name) return route.fulfill({contentType:'text/html',body:'<meta name="guuu-cast-origin" content="https://sender.test"><dialog open><div></div></dialog>'})
    if(name==='sender.html') return route.fulfill({contentType:'text/html',body:(await readFile('web/cast/sender.html','utf8')).split('<script')[0]+'<video muted></video>'})
    if(name==='film') {
      const [start,end]=url.search.slice(1).split(',').map(Number)
      return route.fulfill({body:movie.subarray(start,end)})
    }
    const files={'cast-web.js':'portable/cast-web.js','remux.js':'portable/remux.js','mediabunny.min.mjs':'ui/node_modules/mediabunny/dist/bundles/mediabunny.min.mjs','receiver.js':'web/cast/receiver.js'}
    if(!files[name]) return route.abort()
    await route.fulfill({path:files[name],contentType:'text/javascript'})
  })
  await page.goto('https://vault.test/')
  await page.evaluate(async size=>{
    const {installWebSender}=await import('/cast-web.js')
    window.confirm=()=>true
    window.blocks=[]
    window.controller=new AbortController()
    installWebSender(document.querySelector('div'),{size,async readRange(start,length){
      blocks.push([start,length])
      return new Uint8Array(await (await fetch('/film?'+start+','+(start+length))).arrayBuffer())
    }},controller.signal,console.error)
    document.querySelector('button').click()
  },movie.length)
  const frame=await (await page.waitForSelector('iframe')).contentFrame()
  await frame.waitForSelector('#pick')
  await frame.evaluate(async()=>{
    let down,up
    const session={
      addMessageListener(_,cb){up=cb},endSession(){window.stopped=true},
      async sendMessage(ns,data){
        if(JSON.stringify(data).length>60000) throw Error()
        down({senderId:'mock',data})
      }
    }
    const ctx={addEventListener(){},start(){},stop(){},
      addCustomMessageListener(_,cb){down=cb},sendCustomMessage(ns,owner,msg){up(ns,JSON.stringify(msg))}}
    window.cast={framework:{CastReceiverContext:{getInstance:()=>ctx},system:{EventType:{},MessageType:{}},
      CastContext:{getInstance:()=>({setOptions(){},async requestSession(){},getCurrentSession:()=>session})}}}
    window.chrome??={}
    window.chrome.cast={AutoJoinPolicy:{PAGE_SCOPED:'page'}}
    await import('/receiver.js')
  })
  await frame.addScriptTag({content:(await readFile('web/cast/sender.js','utf8')).replace('vault.invalid','vault.test').replace('REPLACE_ME','1234ABCD')})
  await frame.evaluate(()=>window.__onGCastApiAvailable(true))
  await frame.click('#pick')
  try{
    await frame.waitForFunction(()=>document.querySelector('video').currentTime>0.3,null,{timeout:15000})
    await frame.click('[data-action=pause]')
    await frame.fill('input','36')
    await frame.click('[data-action=seek]')
    await frame.click('[data-action=play]')
    await frame.waitForFunction(()=>document.querySelector('video').currentTime>36.2,null,{timeout:10000})
    const blocks=await page.evaluate(()=>window.blocks)
    assert.ok(blocks.length>1 && blocks.every(([,n])=>n<=262144))
    assert.deepEqual(errors,[])
    await page.evaluate(()=>controller.abort())
    await page.waitForSelector('iframe',{state:'detached'})
  }catch(e){console.error(errors,await page.evaluate(()=>window.blocks.slice(-5)));throw e}
})
