import assert from 'node:assert/strict'
import {launchFixture} from './launch-fixture.mjs'
import {base,origin,storage,unexpected} from './mock-s3.mjs'
import {openSettings} from './settings-helper.mjs'

const browser=await launchFixture({loopback:true})
const page=await browser.newPage({serviceWorkers:'block',viewport:{width:412,height:860}})
const gate=Promise.withResolvers()
let hold=false
page.setDefaultTimeout(12000)
page.on('pageerror',err=>unexpected.push(err.name))
await page.route('**/*',async route=>{
  if(hold && route.request().method()==='PUT') await gate.promise
  return storage(route)
})
const rows=page.locator('#transfer-list [data-state]')
async function add(name){
  if(!await page.isVisible('#upload-files')) await page.click('#import-toggle')
  const choose=page.waitForEvent('filechooser')
  await page.click('#upload-files')
  await (await choose).setFiles({name,mimeType:'text/plain',buffer:Buffer.from('x')})
}
try{
  await page.goto(base)
  await page.selectOption('#mode','create')
  const fields={url:origin,region:'eu-west-4',username:'demo',password:'fictional-secret',accessKey:'example',secretKey:'example-secret'}
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  await page.click('#continue')
  await page.waitForSelector('#drive')
  hold=true
  await add('initial.txt')
  await rows.first().waitFor({state:'attached'})
  for(let i=0;i<10;i++){
    if(i===4){
      await page.fill('#search','initial')
      await page.click('#return-folder')
    }
    await add(i<2?'homonyme.txt':'test-'+i+'.txt')
    await rows.nth(i+1).waitFor({state:'attached'})
    assert.equal(await rows.count(),i+2)
  }
  assert.equal(await rows.filter({hasText:'homonyme.txt'}).count(),2)
  assert.equal(await page.locator('#transfer-list [data-state="queued"]').count(),10)
  hold=false
  gate.resolve()
  await page.waitForFunction(()=>!document.querySelector('#transfer-list [data-state="queued"],#transfer-list [data-state="running"]'))
  await openSettings(page,'about')
  await page.click('#client-diagnostic summary')
  await page.locator('#client-capabilities').filter({hasText:'Construction locale'}).waitFor()
  assert.match(await page.textContent('#client-capabilities'),/Chrome.*Web.*Pont de diffusion.*Erreurs de rendu des transferts : 0/)
  assert.deepEqual(unexpected,[])
}finally{
  gate.resolve()
  await browser.close()
}
