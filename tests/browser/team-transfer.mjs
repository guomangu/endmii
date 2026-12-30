import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'
import {startSyncLab} from './sync-lab.mjs'

const root=await mkdtemp(join(tmpdir(),'team-transfer-'))
const directory=join(root,'state'), kits=join(root,'kits')
const kit=name=>join(kits,name+'.json')
const browser=await chromium.launch()
const lab=await startSyncLab()
let server
const errors=[],frames=[]
const profilePass='profil synchronisé fictif',pass='mot de transfert distinct'
const title='Projet privé.md',text='## Version figée 418',next='Suite strictement privée'
const status=(page,pattern,id='status')=>page.locator('#'+id).filter({hasText:pattern}).waitFor()
const value=page=>page.waitForFunction(expected=>document.querySelector('#editor').value===expected,text)
async function target(id){
  const page=await browser.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',req=>{if(req.postData())frames.push(req.postData())})
  await page.addInitScript(()=>{
    const request=window.fetch.bind(window)
    window.calls=[]
    window.fetch=async(...args)=>{
      const response=await request(...args)
      if(response.url.endsWith('/initialize')){
        window.calls.push([response.status,args[1].body])
        if(response.ok && window.calls.length===1)throw new TypeError('Accusé perdu')
      }
      return response
    }
  })
  await page.goto(server.url)
  await page.setInputFiles('#kit',kit(id+'-1'))
  await page.locator('#editor').waitFor()
  return page
}
async function preview(page,buffer,password=pass,fail=false){
  await page.setInputFiles('#transfer-file',{name:'note.guuu',mimeType:'application/octet-stream',buffer})
  await page.fill('#transfer-password',password)
  await page.click('#transfer-preview')
  await status(page,fail?/illisible/:/Aperçu privé/,'transfer-status')
  assert.equal(await page.inputValue('#transfer-password'),'')
  if(!fail)assert.equal(await page.inputValue('#transfer-text'),text)
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  const listener=createServer().listen(0,'127.0.0.1')
  await once(listener,'listening')
  const {port}=listener.address()
  await new Promise(resolve=>listener.close(resolve))
  server=await startBrowserServer(kit('relay'),{directory,create:true,port})
  const p=await browser.newPage()
  p.setDefaultTimeout(10000)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('dialog',d=>d.accept())
  await p.goto(lab.url)
  await p.fill('#password',profilePass)
  await p.click('#unlock')
  await p.fill('#name',title)
  await p.fill('#editor',text)
  await p.click('#create')
  await status(p,'Note créée')
  const revision=await p.inputValue('#history')
  await p.fill('#team-password',profilePass)
  await p.click('#team-export')
  await status(p,/différent/,'team-status')
  await p.fill('#editor',next)
  await status(p,'Brouillon enregistré')
  await p.fill('#team-password',pass)
  await p.click('#team-export')
  await status(p,/brouillon/,'team-status')
  await p.click('#save')
  await status(p,'Version enregistrée')
  await p.selectOption('#history',revision)
  const before=structuredClone(lab.provider.objects)
  await p.fill('#team-password',pass)
  const [file]=await Promise.all([p.waitForEvent('download'),p.click('#team-export')])
  const bytes=await readFile(await file.path())
  assert.deepEqual(structuredClone(lab.provider.objects),before)
  assert.equal(await p.inputValue('#editor'),next)
  const reader=await target('reader')
  assert.equal(await reader.isVisible('#transfer'),false)
  const a=await target('alice'),b=await target('admin')
  await preview(a,bytes,profilePass,true)
  const damaged=Buffer.from(bytes)
  damaged[damaged.length-1]^=1
  await preview(a,damaged,pass,true)
  await preview(a,bytes)
  assert.equal(await a.textContent('#transfer-name'),title)
  assert.equal(await a.textContent('#transfer-revision'),revision)
  await a.click('#transfer-cancel')
  assert.equal(await a.inputValue('#transfer-text'),'')
  await Promise.all([preview(a,bytes),preview(b,bytes)])
  for(const page of [a,b])assert.deepEqual(await page.evaluate(()=>window.calls),[])
  await Promise.all([a,b].map(page=>page.click('#transfer-confirm')))
  await Promise.all([a,b,reader].map(value))
  const calls=await Promise.all([a,b].map(page=>page.evaluate(()=>window.calls)))
  const [loser,winner]=calls.sort((x,y)=>x.length-y.length)
  assert.deepEqual(loser.map(c=>c[0]),[409])
  assert.deepEqual(winner.map(c=>c[0]),[200,200])
  assert.equal(winner[0][1],winner[1][1])
  for(const secret of [title,text,next,revision,pass,profilePass]){
    assert(!bytes.includes(secret))
    assert(!frames.join('').includes(secret))
  }
  await Promise.all([a,b,reader].map(page=>page.close()))
  await server.close()
  server=await startBrowserServer(undefined,{directory,create:false})
  const fresh=await target('bob')
  await value(fresh)
  assert.equal(await fresh.isVisible('#transfer'),false)
  assert.deepEqual(errors,[])
  console.log('Transfert privé, refus, concurrence, accusé perdu et reprise validés')
}finally{
  await browser.close()
  await lab.close()
  await server?.close()
  await rm(root,{recursive:true,force:true})
}
