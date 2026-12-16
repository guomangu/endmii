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
  let unexpected=0
  page.on('pageerror',()=>unexpected++)
  await page.route('**/*',route=>{
    const url=route.request().url()
    if(url.startsWith(base)||url.startsWith('blob:'+new URL(base).origin+'/')) return route.continue()
    unexpected++
    return route.abort()
  })
  await page.goto(base)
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
  assert.equal(unexpected,0)
  console.log('WebM 3 secondes 320×180, SRT français, VTT anglais et désactivation OK')
} finally {
  await browser?.close()
  rmSync(directory,{recursive:true})
}
