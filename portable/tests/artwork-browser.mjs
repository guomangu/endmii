import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {audioTags} from '../audio-tags.js'

const base='http://127.0.0.1:1420/portable/'
const title='<em>Le lac</em>'
const dir=mkdtempSync(fileURLToPath(new URL('./fixture-',import.meta.url)))
let song
try{
  const path=dir+'/music.mp3'
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','anullsrc=r=44100:cl=mono:d=30',
  '-f','lavfi','-i','color=blue:s=480x480:r=1:d=1','-map','0:a','-map','1:v','-c:a','libmp3lame',
  '-c:v','png','-disposition:v','attached_pic','-threads','1','-id3v2_version','3','-metadata','title='+title,
  '-metadata','artist=Alice','-metadata','album=Voyages','-metadata','date=2026','-f','mp3',path])
  song=readFileSync(path)
}finally{rmSync(dir,{recursive:true})}
const {cover,...tags}=audioTags(new Uint8Array(song))
assert.equal(cover?.type,'image/png')
assert.deepEqual(tags,{title,artist:'Alice',album:'Voyages',year:'2026'})
const start=10+song.subarray(6,10).reduce((n,b)=>n*128+b,0)
const plain=song.subarray(start)
assert.deepEqual(audioTags(new Uint8Array(plain)),{})

const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}})
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',err=>errors.push(err.name))
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(base) && route.request().method()==='GET') return route.continue()
    errors.push('requête imprévue')
    return route.abort()
  })
  await page.goto(base)
  await page.evaluate(async({song,plain})=>{
    const {preview}=await import('./viewer.js')
    const blob=data=>new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'audio/mpeg'})
    const files=[blob(plain),blob(song),blob(plain)]
    const entries=['Retard.mp3','Piste.mp3','Sans tags.mp3'].map((name,i)=>({
      id:String(i),name,parent:'',size:files[i].size
    }))
    window.privateReads=0
    const session={access:'reader',preferences:{},entries,read:id=>files[id],
      artworkNeighbors(){window.privateReads++;return [{id:'private',name:'cover.jpg',parent:'',size:100}]},
      artworkCache:{
        read([key]){
          if(JSON.parse(key)[0]==='0') return new Promise(resolve=>{
            window.releasePrevious=()=>resolve({tags:{title:'Piste précédente'},jpeg:null})
          })
        },
        write(){}
      }}
    await preview(session,entries[0])
  },{song:song.toString('base64'),plain:plain.toString('base64')})
  const dialog=page.locator('dialog.guuu-viewer')
  const image=dialog.locator('.track-card .record img.artwork')
  const track=dialog.locator('.track-title')
  const playing=()=>page.waitForFunction(()=>document.querySelector('.guuu-viewer audio')?.currentTime>0)
  await page.waitForFunction(()=>typeof window.releasePrevious==='function')
  await playing()
  await dialog.locator('#viewer-next').click()
  await image.waitFor()
  await playing()
  await page.evaluate(async()=>{
    window.releasePrevious()
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  })
  assert.equal(await track.textContent(),title)
  assert.equal(await track.locator('em').count(),0)
  assert.equal(await dialog.locator('.track-credits').textContent(),'Alice · Voyages · 2026')
  const art=await image.evaluate(img=>[img.src,img.naturalWidth,img.naturalHeight])
  assert.deepEqual(art.slice(1),[256,256])
  await dialog.getByRole('button',{name:'Réduire le lecteur'}).click()
  await page.locator('dialog.mini .track-duration').filter({hasText:/00:00:30/}).waitFor()
  assert.ok(await image.isVisible())
  assert.equal(await image.getAttribute('src'),art[0])
  assert.deepEqual(await page.evaluate(()=>{
    const {title,artist,album,artwork}=navigator.mediaSession.metadata
    return [title,artist,album,artwork.length]
  }),['GUUU','','',0])
  await dialog.getByRole('button',{name:'Restaurer le lecteur'}).click()
  await dialog.locator('#viewer-next').click()
  await track.filter({hasText:'Sans tags.mp3'}).waitFor()
  await playing()
  assert.equal(await image.count(),0)
  assert.equal(await dialog.locator('.track-credits').textContent(),'')
  assert.equal(await page.evaluate(()=>window.privateReads),0)
  await dialog.getByRole('button',{name:'Fermer',exact:true}).click()
  assert.deepEqual(errors,[])
  console.log('T16 · réponse tardive, pochette intégrée, lecteur réduit et repli invité OK')
}finally{
  await browser.close()
}
