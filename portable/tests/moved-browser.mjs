import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,objects,storage,bucket,unexpected} from './mock-s3.mjs'

const password='synthetic-key-01'
const source={url:origin,region:'eu-west-4',username:'source',accessKey:'demo',secretKey:'demo-secret',password}
const target={url:'https://copy.s3.eu-west-1.example.invalid',region:'eu-west-1',username:'destination',
  accessKey:'new-key',secretKey:'new-secret',password}
const root='guuu-portable-v1/',other=root+'b'.repeat(64)+'/'
const filename='copie.txt',buffer=Buffer.from('Contenu du coffre v1')
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
let reads=0,discoveries=0
try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'})
  page.setDefaultTimeout(15000)
  page.on('pageerror',err=>unexpected.push(err.name))
  await page.route('**/*',storage)
  await page.goto(base)
  async function fill(fields){
    for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  }
  await page.selectOption('#mode','create')
  await fill(source)
  await page.click('#connect')
  await page.check('#ack')
  const recovery=await page.inputValue('#recovery-key')
  await page.click('#continue')
  await page.click('#import-toggle')
  const chooser=page.waitForEvent('filechooser')
  await page.click('#upload-files')
  await (await chooser).setFiles({name:filename,mimeType:'text/plain',buffer})
  const row=page.locator('.entry').filter({hasText:filename})
  await row.waitFor()
  const reference=[...objects.keys()].find(k=>k.endsWith('/account.key')).slice(0,-11)
  assert.match(reference,/^guuu-portable-v1\/[0-9a-f]{64}\/$/)
  const copy=new Map([...objects].map(([key,data])=>[key,Buffer.from(data)]))
  await page.unroute('**/*',storage)
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url())
    if(req.url().startsWith(base) && req.method()==='GET') return route.continue()
    const auth=req.headers().authorization||''
    if(url.origin!==target.url || req.method()!=='GET' || !auth.includes('Credential=new-key/') ||
      !auth.includes('/eu-west-1/s3/aws4_request')){
      unexpected.push('destination, méthode ou signature incorrecte')
      return route.abort()
    }
    const prefix=url.searchParams.get('prefix')
    if(prefix==='guuu/v2/' && url.searchParams.get('delimiter')==='/'){
      discoveries++
      return route.fulfill({status:403,headers:{'access-control-allow-origin':'*'}})
    }
    if(prefix===root && url.searchParams.get('delimiter')==='/'){
      discoveries++
      return route.fulfill({status:200,headers:{'access-control-allow-origin':'*'},
        body:'<ListBucketResult><Prefix>'+root+'</Prefix><Delimiter>/</Delimiter><KeyCount>2</KeyCount>'+
          '<IsTruncated>false</IsTruncated>'+[reference,other].map(p=>'<CommonPrefixes><Prefix>'+p+
          '</Prefix></CommonPrefixes>').join('')+'</ListBucketResult>'})
    }
    const key=prefix??url.pathname.slice(1)
    if(!key.startsWith(reference) && !key.startsWith(other)){
      unexpected.push('préfixe inattendu')
      return route.abort()
    }
    reads++
    return bucket(route,target.url,copy)
  })
  await page.reload()
  await fill(target)
  await page.click('#existing-vault summary')
  await page.waitForSelector('#username:not([required])')
  assert.equal(await page.textContent('#username-label'),'Alias facultatif')
  assert.ok(await page.isVisible('#vault-reference[required]'))
  await page.click('#discover-vaults')
  await page.waitForSelector('#vault-results')
  assert.equal(await page.inputValue('#vault-reference'),'')
  assert.equal(reads,0)
  await page.selectOption('#vault-results',other)
  await page.check('#remember-direct')
  await page.click('#connect')
  await page.waitForSelector('#error:not(:empty)')
  assert.ok(await page.isHidden('#drive'))
  const profiles=()=>page.evaluate(async()=> (await import('./local-profiles.js')).listProfiles())
  assert.deepEqual(await profiles(),[])
  for(const id of ['accessKey','secretKey','password']) assert.equal(await page.inputValue('#'+id),'')
  await fill({accessKey:target.accessKey,secretKey:target.secretKey,password})
  await page.fill('#vault-reference',reference)
  await page.check('#remember-direct')
  await page.click('#connect')
  await row.waitFor()
  assert.equal((await profiles()).length,1)
  // The missing event would otherwise look like a valid empty vault.
  const event=[...copy.keys()].find(key=>key.includes('/journal/'))
  assert.ok(event)
  const encrypted=copy.get(event)
  copy.delete(event)
  await page.reload()
  await page.fill('#local-password',password)
  await page.click('#unlock')
  await page.locator('#error').filter({hasText:'1 événement(s) connu(s) absent(s) et 0 remplacé(s). Maintenez le blocage'}).waitFor()
  assert.ok(await page.isHidden('#drive'))
  assert.equal((await profiles()).length,1)
  copy.set(event,encrypted)
  const before=reads
  await page.reload()
  await page.fill('#local-password',password)
  await page.click('#unlock')
  await row.waitFor()
  assert.ok(reads>before)
  await row.getByRole('button',{name:'Actions · '+filename}).click()
  const download=page.waitForEvent('download')
  await row.getByRole('button',{name:'Télécharger'}).click()
  assert.deepEqual(await readFile(await (await download).path()),buffer)
  await page.reload()
  await page.click('#other-vault')
  await page.selectOption('#mode','recover')
  await fill({...target,username:'',password:recovery})
  await page.click('#existing-vault summary')
  await page.waitForSelector('#username:not([required])')
  assert.equal(await page.textContent('#username-label'),'Alias facultatif')
  assert.ok(await page.isVisible('#vault-reference[required]'))
  await page.fill('#vault-reference',reference)
  await page.click('#connect')
  await row.waitFor()
  assert.equal((await profiles()).length,1)
  assert.equal(discoveries,2)
  assert.deepEqual(unexpected,[])
  assert.deepEqual(copy,objects)
  console.log('Copie v1 OK · choix explicite, échec isolé, reprise locale, téléchargement et récupération sans écriture')
}finally{await browser.close()}
