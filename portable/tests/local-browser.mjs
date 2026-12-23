import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,storage,objects,unexpected} from './mock-s3.mjs'

const dir=await mkdtemp(process.cwd()+'/.guuu-test-')
const fields={url:origin,region:'eu-west-4',username:'demo-owner',accessKey:'demo-access',
  secretKey:'demo-secret',password:'fictional-secret'}
let context,requests=0
async function start(){
  await context?.close()
  context=await chromium.launchPersistentContext(dir,{serviceWorkers:'block',viewport:{width:390,height:844},
    args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  context.setDefaultTimeout(20000)
  const page=context.pages()[0]
  page.on('pageerror',error=>unexpected.push(error.name))
  await context.route('**/*',route=>{
    if(route.request().url().startsWith(origin+'/')) requests++
    return storage(route)
  })
  await page.goto(base)
  return page
}
// Drive appears before the owner's shared catalog finishes reading its settings.
// In this empty vault the final catalog listing has no objects to fetch.
async function openDrive(page,button){
  const listed=page.waitForResponse(response=>{
    const url=new URL(response.url())
    return url.origin===origin && response.request().method()==='GET' &&
      url.searchParams.get('prefix')?.endsWith('/catalog/v1/') && response.ok()
  })
  await page.click(button)
  await page.waitForSelector('#drive')
  assert.equal(await (await listed).finished(),null)
}
async function profiles(page){
  return page.evaluate(async()=> (await import('./local-profiles.js')).listProfiles())
}
try{
  let page=await start()
  await page.selectOption('#mode','create')
  assert.equal(await page.isChecked('#remember-direct'),false)
  assert.equal(await page.isDisabled('#auto-direct'),true)
  await page.check('#remember-direct')
  assert.equal(await page.isDisabled('#auto-direct'),true)
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  assert.deepEqual(await profiles(page),[])
  await openDrive(page,'#continue')
  const rows=await profiles(page)
  assert.equal(rows.length,1)
  assert.equal(rows[0].auto,false)
  const count=requests
  const saved=new Map(objects)
  assert.ok(saved.size>0)
  page=await start()
  await page.waitForSelector('#local-login')
  assert.equal(await page.locator('#access input[type=password]:visible').count(),1)
  assert.ok(await page.isDisabled("#auto-local"))
  assert.equal(await page.isVisible('#url'),false)
  assert.equal(await page.isVisible('#drive'),false)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.fill('#local-password','wrong-password')
  await page.click('#unlock')
  await page.waitForSelector('#error:not(:empty)')
  assert.equal(await page.inputValue('#local-password'),'')
  assert.equal(await page.isVisible('#drive'),false)
  assert.equal(requests,count)
  await page.fill('#local-password',fields.password)
  await openDrive(page,'#unlock')
  assert.ok(requests>count)
  const opened=requests
  await page.click('#lock')
  await page.waitForSelector('#local-login')
  assert.equal(await page.inputValue('#local-password'),'')
  assert.equal((await profiles(page)).length,1)
  // A stale tab prepares a replacement while the active one forgets the profile.
  const stale=await context.newPage()
  await stale.goto(base)
  await stale.waitForSelector('#local-login')
  await stale.evaluate(async password=>{
    const {listProfiles,unlockProfile,prepareProfile,saveProfile}=await import('./local-profiles.js')
    const [{id,generation}]=await listProfiles()
    const config=await unlockProfile(id,password,generation)
    const row=await prepareProfile(config,password,{id,generation,fingerprint:config.fingerprint,journalAnchor:config.journalAnchor})
    window.commitStale=()=>saveProfile(row).then(()=>true,()=>false)
  },fields.password)
  await page.addInitScript(()=>{globalThis.guuuRemember=false})
  await page.reload()
  await page.waitForSelector('#local-login')
  await page.click('#other-vault')
  assert.ok(await page.isDisabled('#remember-direct'))
  await page.click('#saved-vaults')
  page.once('dialog',dialog=>dialog.accept())
  await page.click('#forget-local')
  await page.waitForSelector('#url')
  assert.equal(await stale.evaluate(()=>window.commitStale()),false)
  assert.deepEqual(await profiles(page),[])
  page=await start()
  await page.waitForSelector('#url')
  assert.deepEqual(await profiles(page),[])
  assert.equal(requests,opened)
  assert.deepEqual(objects,saved)
  assert.deepEqual(unexpected,[])
  console.log('Reprise propriétaire Chromium OK, refus local sans S3 et oubli sans écriture distante')
}finally{
  await context?.close()
  await rm(dir,{recursive:true,force:true})
}
