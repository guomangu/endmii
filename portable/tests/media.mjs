import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const directory=mkdtempSync(fileURLToPath(new URL('./fixture-',import.meta.url)))
const base='http://127.0.0.1:1420/portable/'
let browser
try {
  const film=directory+'/langues.webm'
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=320x180:r=15:d=3','-c:v','libvpx','-threads','1',film])
  browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  const page=await browser.newPage({serviceWorkers:'block'})
  await page.context().grantPermissions([])
  await page.addInitScript(()=>{
    window.captureAttempts=0
    for(const name of ['getUserMedia','getDisplayMedia']){
      navigator.mediaDevices[name]=async ()=>{
        window.captureAttempts++
        throw new DOMException('Denied','NotAllowedError')
      }
    }
  })
  let unexpected=0
  page.on('pageerror',()=>unexpected++)
  await page.route('**/*',route=>{
    const url=route.request().url()
    if(url.startsWith(base)||url.startsWith('blob:'+new URL(base).origin+'/')) return route.continue()
    unexpected++
    return route.abort()
  })
  await page.goto(base)
  assert.deepEqual(await page.evaluate(()=>Promise.all(
    ['notifications','camera','microphone'].map(async name=>(await navigator.permissions.query({name})).state)
  )),['denied','denied','denied'])
  const result=await page.evaluate(async data=>{
    const {mediaMetadata}=await import('./metadata.js')
    const {tracks}=await import('./viewer.js')
    const {addSubtitles,parseSubtitles}=await import('./subtitles.js')
    const file=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'langues.webm',{type:'video/webm'})
    const meta=await mediaMetadata(file)
    const rejected=await mediaMetadata(new File(['#EXTM3U\nhttps://invalid.invalid/x'],'langues.webm',{type:'video/webm'}))
    const player=document.createElement('video')
    player.muted=true
    player.id='test-media'
    document.body.prepend(player)
    player.src=URL.createObjectURL(file)
    await player.play()
    player.pause()
    tracks(player,{subtitle:'fr'},document.body)
    addSubtitles(player,'langues.fr.srt','fr',parseSubtitles('1\n00:00:00,100 --> 00:00:02,800\nBonjour'))
    addSubtitles(player,'langues.en.vtt','en',parseSubtitles('WEBVTT\n\n00:00.100 --> 00:02.800\nHello'))
    player.currentTime=1
    return {meta,rejected}
  },readFileSync(film).toString('base64'))
  assert.deepEqual(result,{meta:{width:320,height:180,duration:3},rejected:null})
  const select=page.locator('select[data-track=subtitle]')
  async function active(expected) {
    await page.waitForFunction(value=>{
      const selected=[...document.querySelector('#test-media').textTracks].filter(track=>track.mode==='showing')
      return value ? selected.length===1 && selected[0].activeCues?.[0]?.text===value : selected.length===0
    },expected,{timeout:4000})
  }
  await active('Bonjour')
  await select.selectOption('1')
  await active('Hello')
  await select.selectOption('-1')
  await active(null)
  await checkViewer(page,directory)
  await checkAndroidPort(browser)
  assert.equal(await page.evaluate(()=>window.captureAttempts),0)
  assert.equal(unexpected,0)
  console.log('WebM 3 secondes 320×180, SRT français, VTT anglais et désactivation OK')
} finally {
  await browser?.close()
  rmSync(directory,{recursive:true})
}

async function checkViewer(page,dir) {
  function generate(input,options,name) {
    const path=dir+'/'+name
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',input,...options,'-threads','1',path])
    return readFileSync(path).toString('base64')
  }
  const video=generate('color=green:s=320x180:r=10:d=30',['-c:v','libvpx'],'film.webm')
  const audio=generate('anullsrc=r=8000:cl=mono:d=30',[],'son.wav')
  const pdf=(await page.pdf()).toString('base64')
  await page.reload()
  page.setDefaultTimeout(5000)
  await page.evaluate(async ({video,audio,pdf})=>{
    const {preview}=await import('./viewer.js')
    // Track registration while retaining the browser's real Media Session.
    const system=navigator.mediaSession
    const register=system.setActionHandler.bind(system)
    const actions=new Map()
    system.setActionHandler=(name,handler)=>{
      register(name,handler)
      if(handler) actions.set(name,handler)
      else actions.delete(name)
    }
    window.actionNames=()=>[...actions.keys()]
    window.command=name=>actions.get(name)({})
    const blob=data=>new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))])
    const image=await new Promise(resolve=>document.createElement('canvas').toBlob(resolve))
    const files={'film.webm':blob(video),'son.wav':blob(audio),'suite.wav':blob(audio),
      'photo.png':image,'autre.png':image,'notes.txt':new Blob(['<em>texte</em>']),'page.pdf':blob(pdf)}
    const entries=Object.entries(files).map(([name,file])=>({name,id:name,size:file.size}))
    const session={entries,preferences:{},access:'reader',read:id=>files[id]}
    window.openFixture=name=>preview(session,entries.find(e=>e.name===name))
  },{video,audio,pdf})
  const dialog=page.locator('dialog.guuu-viewer')
  const open=name=>page.evaluate(name=>window.openFixture(name),name)
  const click=name=>dialog.getByRole('button',{name,exact:true}).click()
  const fits=async()=>assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.offsetWidth<=innerWidth))
  // Simulate a WebKit policy denial, then require a trusted gesture on the same player.
  await page.evaluate(()=>{
    const play=HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play=function(){
      HTMLMediaElement.prototype.play=play
      return Promise.reject(new DOMException('','NotAllowedError'))
    }
  })
  await open('son.wav')
  await dialog.getByText('Lecture automatique bloquée.',{exact:false}).waitFor()
  const blocked=await dialog.locator('audio').elementHandle()
  assert.ok(await blocked.evaluate(el=>el.paused))
  await click('Lire')
  await dialog.getByRole('button',{name:'Pause',exact:true}).waitFor()
  await page.waitForFunction(el=>el.isConnected && !el.paused && el.currentTime>0,blocked)
  await click('Pause')
  await dialog.getByRole('button',{name:'Lecture',exact:true}).waitFor()
  for(const width of [320,1440]){
    await page.setViewportSize({width,height:width===320?640:900})
    for(const name of ['film.webm','son.wav']){
      await open(name)
      const player=dialog.locator('video,audio')
      await dialog.locator('.media-info').waitFor()
      await fits()
      await player.evaluate(el=>el.pause())
      await click('Lecture')
      await dialog.getByRole('button',{name:'Pause',exact:true}).waitFor()
      const original=await player.elementHandle()
      await click('Réduire le lecteur')
      await page.locator('dialog.guuu-viewer.mini[open]:not(:modal)').waitFor()
      await fits()
      await page.locator('#url').fill('https://demo.example.invalid')
      assert.ok(await original.evaluate(el=>el.isConnected && !el.paused))
      assert.deepEqual(await page.evaluate(()=>{
        const {title,artist,album,artwork}=navigator.mediaSession.metadata
        return [title,artist,album,artwork.length]
      }),['GUUU','','',0])
      await page.evaluate(()=>window.command('pause'))
      await dialog.getByRole('button',{name:'Lecture',exact:true}).waitFor()
      await page.evaluate(()=>window.command('play'))
      await dialog.getByRole('button',{name:'Pause',exact:true}).waitFor()
      await click('Restaurer le lecteur')
      await page.locator('dialog.guuu-viewer:modal:not(.mini)').waitFor()
      assert.ok(await original.evaluate(el=>el.isConnected && !el.paused))
      await page.keyboard.press('k')
      await dialog.getByRole('button',{name:'Lecture',exact:true}).waitFor()
      const start=await player.evaluate(el=>el.currentTime)
      for(const [key,delta] of [['l',10],['j',0]]){
        await page.keyboard.press(key)
        assert.ok(Math.abs(await player.evaluate(el=>el.currentTime)-start-delta)<0.2)
      }
      assert.equal(await dialog.getByRole('button',{name:/10 s/}).count(),0)
      await dialog.getByLabel('Vitesse').selectOption('1.5')
      assert.equal(await player.evaluate(el=>el.playbackRate),1.5)
      if(name==='film.webm' && await player.evaluate(el=>document.fullscreenEnabled && !!el.requestFullscreen)){
        await click('Plein écran')
        await page.waitForFunction(()=>document.fullscreenElement?.classList.contains('viewer-stage'))
        await page.evaluate(()=>document.exitFullscreen())
      }
      if(name==='son.wav'){
        await dialog.locator('#queue-filter').selectOption('Musique')
        await dialog.locator('.queue button:enabled').click()
        assert.ok(await dialog.locator('#viewer-next').isDisabled())
        assert.equal(await dialog.locator('h2').textContent(),'suite.wav')
      }
      await click('Réduire le lecteur')
      if(name==='son.wav'){
        await page.evaluate(()=>window.command('previoustrack'))
        await page.locator('dialog.mini audio').waitFor()
        assert.equal(await dialog.locator('h2').textContent(),'son.wav')
      }
      const node=await player.elementHandle()
      if(width===320) await page.evaluate(()=>document.getElementById('lock-all').click())
      else await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
      assert.equal(await dialog.count(),0)
      assert.deepEqual(await page.evaluate(()=>[
        navigator.mediaSession.metadata,navigator.mediaSession.playbackState,window.actionNames()
      ]),[null,'none',[]])
      assert.ok(await node.evaluate(el=>el.paused && !el.hasAttribute('src')))
    }
    for(const name of ['photo.png','notes.txt']){
      await open(name)
      await fits()
      assert.equal(await dialog.getByRole('button',{name:'Réduire le lecteur'}).count(),0)
      await click('Agrandir')
      assert.equal(await dialog.locator('output').textContent(),'125 %')
      await click('Ajuster')
      assert.equal(await dialog.locator('output').textContent(),'100 %')
      if(name==='notes.txt') assert.equal(await dialog.locator('pre').textContent(),'<em>texte</em>')
      await page.keyboard.press('ArrowRight')
      assert.equal(await dialog.locator('h2').textContent(),name==='photo.png'?'autre.png':'page.pdf')
      if(name==='notes.txt') assert.equal(await dialog.locator('iframe').getAttribute('sandbox'),'')
      await click('Précédent')
      assert.equal(await dialog.locator('h2').textContent(),name)
      await click('Fermer')
    }
    await open('film.webm')
    await dialog.locator('.media-info').waitFor()
    await dialog.locator('#queue-toggle').click()
    assert.ok(await dialog.locator('#queue-filter').isHidden())
    await dialog.locator('#queue-toggle').click()
    await dialog.locator('#queue-filter').selectOption('Images')
    assert.ok(await dialog.locator('#viewer-prev').isDisabled())
    await dialog.locator('#viewer-next').click()
    assert.equal(await dialog.locator('h2').textContent(),'photo.png')
    await dialog.locator('#queue-filter').selectOption('Documents')
    await dialog.locator('#viewer-next').click()
    assert.equal(await dialog.locator('h2').textContent(),'notes.txt')
    await dialog.locator('#queue-filter').selectOption('Musique')
    await dialog.locator('#viewer-next').click()
    assert.equal(await dialog.locator('h2').textContent(),'son.wav')
    await fits()
    await click('Fermer')
    await open('son.wav')
    await dialog.locator('.media-info').waitFor()
    await dialog.locator('#queue-filter').selectOption('Musique')
    const finish=()=>dialog.locator('audio').evaluate(async el=>{
      el.currentTime=el.duration-0.2
      await el.play()
    })
    await finish()
    await dialog.locator('h2').filter({hasText:'suite.wav'}).waitFor()
    await dialog.locator('.media-info').waitFor()
    await finish()
    await page.waitForFunction(()=>document.querySelector('.guuu-viewer audio')?.ended)
    assert.equal(await dialog.locator('h2').textContent(),'suite.wav')
    await click('Fermer')
    console.log('Lecteur multimédia et documents OK',width)
  }

  await page.evaluate(()=>{
    window.requests=[]
    window.guuuFullscreen=value=>{
      requests.push(value)
      window.guuuFullscreenActive=value
      window.dispatchEvent(new CustomEvent('guuu-fullscreen',{detail:value}))
    }
  })
  await open('film.webm')
  const film=dialog.locator('video')
  await film.evaluate(v=>v.play())
  const original=await film.elementHandle()
  for(const action of ['Escape','native','mini','close']){
    const icon=dialog.locator('#viewer-video-fullscreen')
    if(action==='Escape') await icon.click()
    else await dialog.locator('#viewer-fullscreen').click()
    await page.waitForSelector('dialog.gtk-fullscreen')
    assert.equal(await icon.getAttribute('aria-pressed'),'true')
    assert.ok(await dialog.locator('.playlist-panel').isHidden())
    if(action==='Escape'){
      await page.waitForSelector('dialog.gtk-idle')
      await page.mouse.move(100,300)
      await page.waitForSelector('dialog.gtk-fullscreen:not(.gtk-idle)')
    }
    assert.ok(await original.evaluate(v=>v.isConnected && !v.paused && !document.fullscreenElement))
    if(action==='Escape') await page.keyboard.press('Escape')
    if(action==='native') await page.evaluate(()=>{
      window.guuuFullscreenActive=false
      window.dispatchEvent(new CustomEvent('guuu-fullscreen',{detail:false}))
    })
    if(action==='mini'){
      await click('Réduire le lecteur')
      await click('Restaurer le lecteur')
    }
    if(action==='close') await click('Fermer')
    assert.equal(await page.locator('.gtk-fullscreen').count(),0)
  }
  assert.equal(await dialog.count(),0)
  assert.deepEqual(await page.evaluate(()=>window.requests),[true,false,true,true,false,true,false])
  console.log('Plein écran GTK simulé, Échap, sortie native, réduction et fermeture OK')
}

// Simulate only the WebView message port, never the Android service.
async function checkAndroidPort(browser) {
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(5000)
  const origin='https://appassets.androidplatform.net/portable/'
  const script=await (await page.request.get(base+'background.js')).text()
  await page.route('**/*',route=>{
    const url=route.request().url()
    if(url===origin) return route.fulfill({contentType:'text/html',body:'<p id="error"></p>'})
    if(url===origin+'background.js') return route.fulfill({contentType:'text/javascript',body:script})
    return route.abort()
  })
  await page.goto(origin)
  await page.evaluate(async()=>{
    const api=await import('./background.js')
    const {port1,port2}=new MessageChannel()
    window.events=[]
    window.send=data=>port1.postMessage(data)
    port1.onmessage=event=>events.push(JSON.parse(event.data))
    const connect=origin=>window.dispatchEvent(new MessageEvent('message',{
      data:'guuu-background',ports:[port2],origin
    }))
    connect('https://other.invalid')
    connect(location.origin)
    const actions={
      pause:()=>api.notifyMedia('paused',actions),
      stop:()=>api.notifyMedia('off')
    }
    api.notifyMedia('playing',actions)
  })
  await page.waitForFunction(()=>events.at(-1)?.media==='playing')
  await page.evaluate(()=>send('pause'))
  await page.waitForFunction(()=>events.at(-1)?.media==='paused')
  await page.evaluate(()=>send('stop'))
  await page.waitForFunction(()=>events.at(-1)?.media==='off')
  assert.deepEqual(await page.evaluate(()=>events),
    ['off','playing','paused','off'].map(media=>({media,transfer:false})))
  await page.close()
  console.log('Port WebView simulé, commandes et confidentialité OK')
}
