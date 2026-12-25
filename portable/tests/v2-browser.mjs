import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,objects,storage,bucket,unexpected} from './mock-s3.mjs'

const password='synthetic-key-02'
const source={url:origin,region:'eu-west-4',accessKey:'demo',secretKey:'demo-secret',password}
const target={url:'https://copy.s3.eu-west-1.example.invalid',region:'eu-west-1',
  accessKey:'new-key',secretKey:'new-secret',password}
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'})
  page.setDefaultTimeout(15000)
  page.on('pageerror',err=>unexpected.push(err.name))
  await page.route('**/*',storage)
  await page.goto(base)
  async function fill(fields){
    for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  }
  const row=name=>page.locator('.entry').filter({hasText:name})
  async function upload(name){
    await page.click('#import-toggle')
    const chooser=page.waitForEvent('filechooser')
    await page.click('#upload-files')
    await (await chooser).setFiles({name,mimeType:'text/plain',buffer:Buffer.from(name)})
    await row(name).waitFor()
  }
  await page.selectOption('#mode','create')
  assert.equal(await page.locator('#create-v2, #v2-option').count(),0)
  await page.fill('#username','')
  assert.ok(await page.isVisible('#username:not([required])'))
  await fill(source)
  await page.click('#connect')
  await page.waitForSelector('#ack')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#recovery',{state:'hidden'})
  assert.equal(objects.size,0)
  assert.equal(await page.inputValue('#recovery-key'),'')
  assert.equal(await page.inputValue('#recovery-reference'),'')
  await page.reload()
  await page.selectOption('#mode','create')
  await page.fill('#username','')
  assert.ok(await page.isVisible('#username:not([required])'))
  await fill(source)
  await page.click('#connect')
  await page.check('#ack')
  const reference=await page.inputValue('#recovery-reference')
  const recovery=await page.inputValue('#recovery-key')
  assert.match(reference,/^guuu\/v2\/[a-f0-9]{64}\/$/)
  assert.equal(objects.size,0)
  // Finish the source catalog request before copying the vault and changing origins.
  const listed=page.waitForResponse(response=>{
    const url=new URL(response.url())
    return url.origin===origin && response.request().method()==='GET' &&
      url.searchParams.get('prefix')===reference+'catalog/v1/' && response.ok()
  })
  await page.click('#continue')
  assert.equal(await (await listed).finished(),null)
  await upload('source.txt')
  const descriptor=reference+'vault.json'
  const canonical=JSON.stringify({version:2,id:reference.split('/')[2]})
  assert.equal(objects.get(descriptor).toString(),canonical)
  const copy=new Map([...objects].map(([key,data])=>[key,Buffer.from(data)]))
  await page.goto('about:blank')
  await page.unroute('**/*',storage)
  let allowWrite=false
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url())
    if(req.url().startsWith(base) && req.method()==='GET') return route.continue()
    const key=url.searchParams.get('prefix')??url.pathname.slice(1)
    if(!key.startsWith(reference) || (req.method()!=='GET' && !allowWrite)){
      unexpected.push('écriture ou préfixe inattendu')
      return route.abort()
    }
    return bucket(route,target.url,copy)
  })
  // Disabling new v2 vaults must still allow repair of an existing vault.
  await page.addInitScript(()=>{globalThis.guuuCreateV2=false})
  copy.delete(descriptor)
  await page.goto(base)
  await fill(target)
  await page.click('#existing-vault summary')
  await page.fill('#vault-reference',reference)
  await page.click('#connect')
  await page.waitForSelector('#repair-descriptor')
  assert.ok(!await page.isChecked('#repair-descriptor'))
  assert.ok(!copy.has(descriptor))
  await page.check('#repair-descriptor')
  for(const id of ['accessKey','secretKey','password']) assert.equal(await page.inputValue('#'+id),'')
  await fill({accessKey:target.accessKey,secretKey:target.secretKey,password})
  allowWrite=true
  await page.click('#connect')
  await row('source.txt').waitFor()
  allowWrite=false
  assert.deepEqual(copy,objects)
  // The disabled creation flag must not disable readers or updates.
  await page.reload()
  await page.selectOption('#mode','create')
  assert.ok(await page.isVisible('#username[required]'))
  await page.selectOption('#mode','login')
  await fill(target)
  await page.click('#existing-vault summary')
  await page.fill('#vault-reference',reference)
  await page.check('#remember-direct')
  await page.click('#connect')
  await row('source.txt').waitFor()
  assert.deepEqual(copy,objects)
  allowWrite=true
  await upload('destination.txt')
  allowWrite=false
  assert.ok(copy.size>objects.size)
  for(const [key,data] of objects) assert.deepEqual(copy.get(key),data)
  await page.reload()
  await page.fill('#local-password',password)
  await page.click('#unlock')
  const name='destination.txt'
  await row(name).getByRole('button',{name:'Actions · '+name}).click()
  const download=page.waitForEvent('download')
  await row(name).getByRole('button',{name:'Télécharger'}).click()
  assert.deepEqual(await readFile(await (await download).path()),Buffer.from(name))
  await page.reload()
  await page.click('#other-vault')
  await page.selectOption('#mode','recover')
  await fill({...target,password:recovery})
  await page.click('#existing-vault summary')
  await page.fill('#vault-reference',reference)
  await page.click('#connect')
  await row(name).waitFor()
  assert.deepEqual(unexpected,[])
  console.log('v2 OK · création, copie, écriture, reprise locale et récupération avec création désactivée')
}finally{await browser.close()}
