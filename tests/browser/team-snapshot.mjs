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
import {verifySnapshot} from '../team/signatures.mjs'

const root=await mkdtemp(join(tmpdir(),'team-snapshot-'))
const directory=join(root,'state')
const kits=join(root,'kits')
const kit=name=>join(kits,name+'.json')
const marker='COPIE_PRIVEE_491'
const snapshots=[],errors=[]
const browser=await chromium.launch()
let server
const status=(page,text)=>page.locator('#snapshot-status').filter({hasText:text}).waitFor()
const value=(page,text)=>page.waitForFunction(expected=>document.querySelector('#editor').value===expected,text)
async function profile(device,alter=false){
  const page=await browser.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',req=>{
    if(req.url().endsWith('/snapshot')) snapshots.push(req.postDataJSON())
  })
  if(alter) await page.route('**/latest',async route=>{
    const response=await route.fetch()
    const body=await response.json()
    body.snapshot.cipher='!'+body.snapshot.cipher.slice(1)
    await route.fulfill({response,json:body})
  })
  await page.goto(server.url)
  await page.setInputFiles('#kit',kit(device+'-1'))
  await page.locator('#editor').waitFor()
  return page
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  const listener=createServer()
  listener.listen(0,'127.0.0.1')
  await once(listener,'listening')
  const {port}=listener.address()
  await new Promise(resolve=>listener.close(resolve))
  server=await startBrowserServer(kit('relay'),{directory,create:true,port})
  const admin=await profile('admin')
  let content=marker
  for(let i=1;i<=10;i++){
    content+=' · '+i
    const posted=admin.waitForResponse(res=>res.url().endsWith('/append') && res.status()===200)
    await admin.fill('#editor',content)
    await posted
    await admin.locator('#status').filter({hasText:'Synchronisé'}).waitFor()
  }
  await status(admin,/enregistré.*10/i)
  assert.equal(snapshots.length,1)
  const [author]=JSON.parse(await readFile(kit('relay'),'utf8'))
  assert.equal(verifySnapshot(snapshots[0],author.publicKey),true)
  assert.equal(JSON.stringify(snapshots).includes(marker),false)
  content+=' après'
  await admin.fill('#editor',content)
  await admin.locator('#status').filter({hasText:'Synchronisé'}).waitFor()
  await admin.click('#toggle')
  await admin.fill('#editor',content+' local')
  await admin.waitForSelector('#pending[data-durable=true]')
  assert.equal(await admin.locator('#snapshot').isDisabled(),true)
  await admin.close()
  await server.close()
  server=undefined
  assert.equal((await readFile(join(directory,'team.sqlite'))).includes(marker),false)
  server=await startBrowserServer(undefined,{directory,create:false})
  const fresh=await profile('reader')
  await status(fresh,/restauré.*10/i)
  await value(fresh,content)
  assert.equal(await fresh.locator('#snapshot').isDisabled(),true)
  const damaged=await profile('reader',true)
  await status(damaged,/refusé/i)
  await value(damaged,content)
  const editor=await profile('alice')
  await value(editor,content)
  await editor.click('#snapshot')
  await status(editor,/enregistré.*11/i)
  assert.equal(snapshots.length,2)
  assert.deepEqual(errors,[])
  console.log('Instantané automatique, redémarrage, relecture, altération et suite validés dans Chromium')
}finally{
  await browser.close()
  await server?.close()
  await rm(root,{recursive:true,force:true})
}
