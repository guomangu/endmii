import assert from 'node:assert/strict'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {encodeArchive} from '../archive.js'
import {randomId} from '../crypto.js'

const password=randomId()
const data=new TextEncoder().encode('GUUU')
const entry={id:randomId(),name:'test.txt',type:'text/plain',size:data.length,modified:123,
  parent:'',favorite:true,tags:['test'],folder:false,resume:0}
const manifest={entries:[entry],preferences:{theme:'dark',audio:'fr',subtitle:'off'},history:[],playlists:[]}
const blob=await encodeArchive(manifest,async function*(){yield data},password)
const archive=Buffer.from(await blob.arrayBuffer())
const base='http://127.0.0.1:1420/portable/'
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
try {
  const page=await browser.newPage({viewport:{width:320,height:780},serviceWorkers:'block'})
  let unexpected=0
  page.on('pageerror',()=>unexpected++)
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(base) && route.request().method()==='GET') return route.continue()
    unexpected++
    return route.abort()
  })
  await page.goto(base)
  // app.js starts these local module graphs on load without awaiting them.
  await page.evaluate(async()=>{
    await Promise.all([import('./viewer.js'),import('./vault-backup.js'),import('./zip-export.js')])
  })
  await page.context().setOffline(true)
  page.on('request',()=>unexpected++)
  await page.click('#open-link-access')
  await page.setInputFiles('#paste-link-file',{name:'test.guuu',mimeType:'application/octet-stream',buffer:archive})
  await page.locator('#paste-preview').filter({hasText:/sauvegarde.*Vérifier hors ligne/}).waitFor()
  assert.equal(await page.inputValue('#paste-link-url'),'')
  await page.click('#route-file')
  assert.equal(await page.locator('#verify-file').evaluate(field=>field.files[0].size),archive.length)
  await page.fill('#verify-password',password)
  await page.evaluate(()=>{location.hash='link='+['a'.repeat(64),'b'.repeat(64),'c'.repeat(64),'0'].join('.')})
  await page.waitForSelector('#waiting-link')
  assert.equal(new URL(page.url()).hash,'')
  await page.click('#defer-link')
  await page.click('#discard-link')
  assert.ok(await page.inputValue('#verify-password')===password)
  assert.ok(await page.evaluate(()=>!navigator.onLine && document.documentElement.scrollWidth<=innerWidth))
  async function verify(buffer,key,pattern) {
    await page.locator('#verify-file').setInputFiles({name:'test.guuu',mimeType:'application/octet-stream',buffer})
    await page.locator('#verify-password').fill(key)
    await page.locator('#verify-submit').click()
    await page.locator('#verify-result').filter({hasText:pattern}).waitFor({timeout:15000})
    assert.equal(await page.locator('#verify-password').inputValue(),'')
    assert.equal(await page.locator('#verify-file').inputValue(),'')
    assert.equal(await page.locator('#drive').isVisible(),false)
  }
  await verify(Buffer.from('GUUU-ACCESS\n1\n'),password,/Ouvrir un code, un lien ou un fichier/)
  await verify(archive,password,/Sauvegarde vérifiée.*1 élément/)
  await verify(archive,randomId(),/Archive invalide/)
  await verify(archive.subarray(0,-1),password,/Archive invalide/)
  archive[archive.length-1]^=1
  await verify(archive,password,/Archive invalide/)
  assert.equal(unexpected,0)
  console.log('Chromium déconnecté : archive Node acceptée, mot de passe faux, troncature et altération refusés')
} finally { await browser.close() }
