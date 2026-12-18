import {openSettings} from './settings-helper.mjs'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,objects,bucket,unexpected} from './mock-s3.mjs'

const password='synthetic-key-03',kitPassword='synthetic-backup-03'
const source={url:origin,region:'eu-west-4',accessKey:'demo',secretKey:'demo-secret',password}
const target={url:'https://copy.s3.eu-west-1.example.invalid',region:'eu-west-1',
  accessKey:'new-key',secretKey:'new-secret'}
const rotated={accessKey:'rotated-key',secretKey:'rotated-secret',password}
const copy=new Map(),probe=new Map(),writes=[]
let stage='create'
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
try{
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(15000)
  page.on('pageerror',err=>unexpected.push(err.name))
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url())
    if(req.url().startsWith(base) && req.method()==='GET') return route.continue()
    const toCopy=url.origin===target.url
    if(toCopy && req.headers().authorization?.includes('Credential=denied-key/'))
      return route.fulfill({status:403,headers:{'access-control-allow-origin':'*'}})
    if((!toCopy && stage!=='create' && (req.method()!=='GET'||stage==='rotate'||stage==='restore')) ||
      (stage==='rotate' && !req.headers().authorization?.includes('Credential=rotated-key/'))){
      unexpected.push('source ou accès non autorisés')
      return route.abort()
    }
    if(toCopy && url.pathname==='/conditional-probe' && req.headers()['if-none-match']==='*')
      return bucket(route,target.url,probe)
    if(toCopy && req.method()==='PUT'){
      writes.push(url.pathname.slice(1))
      if(!['copy','restore'].includes(stage) || req.headers()['if-none-match']!=='*'){
        unexpected.push('écriture non confirmée')
        return route.abort()
      }
    }
    return toCopy?bucket(route,target.url,copy):bucket(route,origin,objects)
  })
  async function fill(fields,prefix=''){
    for(const [id,value] of Object.entries(fields)) await page.fill('#'+prefix+id,value)
  }
  async function save(button){
    const event=page.waitForEvent('download')
    await page.click('#'+button)
    const file=await event
    return {name:file.suggestedFilename(),mimeType:'application/json',buffer:await readFile(await file.path())}
  }
  const profiles=()=>page.evaluate(async()=> (await import('./local-profiles.js')).listProfiles())
  await page.goto(base)
  await page.selectOption('#mode','create')
  await page.fill('#username','')
  assert.ok(await page.isVisible('#username:not([required])'))
  await fill(source)
  await page.click('#connect')
  await page.check('#ack')
  const reference=await page.inputValue('#recovery-reference')
  const recovery=await page.inputValue('#recovery-key')
  await page.click('#continue')
  await page.click('#import-toggle')
  const chooser=page.waitForEvent('filechooser')
  await page.click('#upload-files')
  await (await chooser).setFiles({name:'copie.txt',mimeType:'text/plain',buffer:Buffer.from('migration')})
  const row=page.locator('.entry').filter({hasText:'copie.txt'})
  await row.waitFor()
  stage='inspect'
  await openSettings(page,'backup')
  await page.click('#owner-tools > summary')
  const ref=await save('export-reference')
  assert.equal(JSON.parse(ref.buffer).prefix,reference)
  await page.fill('#owner-kit-password',kitPassword)
  const kit=await save('export-owner-kit')
  for(const file of [ref,kit]){
    for(const secret of [password,kitPassword,recovery,source.secretKey,source.url])
      assert.ok(secret && !file.buffer.includes(secret))
  }
  await openSettings(page,'storage')
  await page.click('#migration-controls > summary')
  await fill(target,'migration-')
  await page.click('#migration-inspect')
  await page.waitForSelector('#migration-confirm')
  assert.equal(copy.size,0)
  assert.ok(!(await page.textContent('#migration-plan')).includes(target.secretKey))
  const statuses=await page.evaluate(async url=>{
    const codes=[]
    for(const body of ['first','second']){
      const response=await fetch(url+'/conditional-probe',{method:'PUT',headers:{'If-None-Match':'*'},body})
      codes.push(response.status)
    }
    return codes
  },target.url)
  assert.deepEqual(statuses,[200,412])
  assert.equal(probe.get('conditional-probe').toString(),'first')
  await page.check('#migration-confirm')
  await page.check('#migration-save')
  await page.fill('#migration-password',password)
  stage='copy'
  await page.click('#migration-copy')
  await page.waitForSelector('#migration-test')
  assert.ok(await page.isHidden('#migration-switch'))
  assert.deepEqual(await profiles(),[])
  await page.click('#migration-test')
  await page.waitForSelector('#migration-switch')
  assert.deepEqual(copy,objects)
  assert.equal(writes.at(-1),reference+'account.key')
  assert.deepEqual(await profiles(),[])
  await page.click('#migration-switch')
  await page.waitForFunction(url=>document.querySelector('#account').selectedOptions[0]?.textContent.includes(url),new URL(target.url).hostname)
  const [profile]=await profiles()
  assert.ok(profile)
  await page.reload()
  await page.fill('#local-password',password)
  await page.click('#edit-local')
  await page.waitForSelector('#accessKey')
  assert.equal(await page.inputValue('#url'),target.url)
  assert.equal(await page.inputValue('#vault-reference'),reference)
  await fill({...rotated,accessKey:'denied-key'})
  page.once('dialog',dialog=>dialog.accept())
  await page.click('#connect')
  await page.waitForSelector('#error:not(:empty)')
  assert.deepEqual(await profiles(),[profile])
  assert.ok(await page.isHidden('#drive'))
  for(const id of Object.keys(rotated)) assert.equal(await page.inputValue('#'+id),'')
  stage='rotate'
  await fill(rotated)
  page.once('dialog',dialog=>dialog.accept())
  await page.click('#connect')
  await row.waitFor()
  const changed=await profiles()
  assert.equal(changed.length,1)
  assert.equal(changed[0].id,profile.id)
  assert.notEqual(changed[0].generation,profile.generation)
  await page.addInitScript(()=>{globalThis.guuuMigration=false})
  await page.reload()
  await page.fill('#local-password',password)
  await page.click('#unlock')
  await row.waitFor()
  await openSettings(page,'storage')
  assert.ok(await page.isHidden('#migration-controls'))
  assert.deepEqual(copy,objects)
  await page.reload()
  await page.click('#other-vault')
  await fill({...target,...rotated})
  await page.click('#existing-vault summary')
  await page.setInputFiles('#reference-file',ref)
  await page.waitForFunction(prefix=>document.querySelector('#vault-reference').value===prefix,reference)
  await page.click('#kit-restore-tools summary')
  await page.setInputFiles('#kit-restore-file',kit)
  await page.fill('#kit-restore-password',kitPassword)
  await page.click('#kit-inspect')
  await page.check('#kit-restore-confirm')
  stage='restore'
  copy.delete(reference+'account.key')
  const count=writes.length
  page.once('dialog',dialog=>dialog.accept())
  await page.click('#kit-restore')
  await page.locator('#kit-status').filter({hasText:'Informations de récupération restaurées'}).waitFor()
  await page.fill('#password',password)
  await page.click('#connect')
  await row.waitFor()
  assert.equal(writes.length,count+1)
  assert.deepEqual(copy,objects)
  assert.deepEqual(unexpected,[])
  console.log('Migration v2 OK · copie, bascule, rotation, réouverture et restauration du kit sans écriture sur la source')
}finally{await browser.close()}
