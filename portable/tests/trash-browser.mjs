import {openSettings} from './settings-helper.mjs'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,bucket,objects,unexpected} from './mock-s3.mjs'
import {randomId} from '../crypto.js'

const url='https://demo.s3.eu-west-4.idrivee2.com'
const fields={url,region:'eu-west-4',username:'demo',password:randomId(),accessKey:randomId(),secretKey:randomId()}
const name='Rapport.txt',buffer=Buffer.from('Document à restaurer'),phrase=randomId()
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
const folder=page=>page.locator('.entry .open').filter({hasText:'Archives'})
const child=page=>page.locator('.entry').filter({hasText:name})
const fits=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
async function device(width,mode='open'){
  const page=await browser.newPage({viewport:{width,height:800},serviceWorkers:'block'})
  page.setDefaultTimeout(15000)
  page.on('console',message=>{
    if(message.type()==='error' && /<path>|svg|attribute d:/i.test(message.text())) unexpected.push('SVG')
  })
  page.on('pageerror',()=>unexpected.push('script'))
  await page.route('**/*',route=>{
    const req=route.request(),target=new URL(req.url())
    if(target.origin===url && req.method()==='GET' && target.searchParams.get('max-keys')==='1'){
      return route.fulfill({status:403,headers:{'access-control-allow-origin':'*'},body:'<Error><Code>AccessDenied</Code></Error>'})
    }
    if(mode==='reader' && req.method()!=='GET') unexpected.push('écriture invitée')
    return bucket(route,url,objects)
  })
  await page.goto(base)
  if(mode==='reader') return page
  if(mode==='create') await page.selectOption('#mode','create')
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  if(mode==='create'){
    await page.check('#ack')
    await page.click('#continue')
  }
  await page.waitForSelector('#drive')
  assert.ok(await page.locator('#trash-section svg path').evaluate(path=>
    /^M/i.test(path.getAttribute('d')) && path.getTotalLength()>0))
  return page
}
async function confirm(page,selector,allow){
  const answer=page.waitForEvent('dialog').then(async d=>{
    const question=d.message()
    if(allow) await d.accept()
    else await d.dismiss()
    return question
  })
  await page.click(selector)
  const question=await answer
  assert.match(question,selector.includes('restore')?/Restaurer/:/Supprimer/)
  assert.match(question,/2 éléments · 1 dossier · 1 fichier/)
  await page.waitForFunction(()=>!document.querySelector('#drive').inert)
}
try{
  const owner=await device(1366,'create')
  await openSettings(owner,'shares')
  await owner.click('#share-controls > summary')
  await owner.fill('#share-bucket','demo')
  await owner.fill('#share-password',fields.password)
  await owner.fill('#share-phrase',phrase)
  await owner.click('#share-submit')
  const download=owner.waitForEvent('download')
  await owner.click('#share-invitation')
  const invitation=await readFile(await (await download).path())
  await owner.click('#account-tools > summary')
  await owner.click('#import-toggle')
  await owner.click('#mkdir')
  await owner.fill('#folder-name','Archives')
  await owner.click('#new-folder .primary')
  await folder(owner).click()
  if(!await owner.isVisible('#upload-files')) await owner.click('#import-toggle')
  const chooser=owner.waitForEvent('filechooser')
  await owner.click('#upload-files')
  await (await chooser).setFiles({name,mimeType:'text/plain',buffer})
  await child(owner).waitFor()
  await owner.context().close()
  const original=new Map(objects)
  for(const width of [1366,320]){
    const page=await device(width)
    await page.click('#select-files')
    await page.check('.select-entry')
    await folder(page).click()
    await child(page).locator('.select-entry').check()
    assert.match(await page.innerText('#selection-count'),/^2 éléments/)
    await fits(page)
    const count=objects.size
    await confirm(page,'#delete-selection',false)
    assert.equal(objects.size,count)
    assert.ok(await child(page).locator('.select-entry').isChecked())
    assert.match(await page.innerText('#selection-count'),/^2 éléments/)
    await confirm(page,'#delete-selection',true)
    await page.locator('#trash-result').filter({hasText:'Déplacement vers la corbeille terminé'}).waitFor()
    await page.context().close()

    const reopened=await device(width)
    assert.equal(await reopened.locator('.entry').count(),0)
    await reopened.click('#trash-section')
    await reopened.waitForSelector('.restore-entry')
    assert.equal(await reopened.locator('.entry').count(),1)
    assert.match(await reopened.innerText('.trash-label'),/Archives.*2 éléments/s)
    await fits(reopened)
    let restore='.restore-entry'
    if(width===320){
      await reopened.click('#select-files')
      await reopened.check('#select-all')
      assert.ok(await reopened.isHidden('#delete-selection'))
      await fits(reopened)
      restore='#restore-selection'
    }
    await confirm(reopened,restore,false)
    assert.equal(await reopened.locator('.entry').count(),1)
    await confirm(reopened,restore,true)
    await reopened.locator('#trash-result').filter({hasText:'Restauration terminée'}).waitFor()
    assert.equal(await reopened.locator('.entry').count(),0)
    await reopened.context().close()
    const restored=await device(width)
    await folder(restored).click()
    const row=child(restored)
    if(width===320) await row.locator('.more').click()
    const pending=restored.waitForEvent('download')
    await row.getByRole('button',{name:'Télécharger'}).click()
    assert.deepEqual(await readFile(await (await pending).path()),buffer)
    await restored.context().close()
    console.log('Corbeille, annulations, réouvertures et octets restaurés OK',width)
  }
  const guest=await device(320,'reader')
  await guest.click('#join-controls summary')
  await guest.setInputFiles('#join-file',{name:'invitation.guuuinvite',mimeType:'application/octet-stream',buffer:invitation})
  for(const [id,value] of Object.entries({phrase,url,accessKey:randomId(),secretKey:randomId()}))
    await guest.fill('#join-'+id,value)
  await guest.check('#join-consent')
  await guest.click('#join-submit')
  await folder(guest).waitFor()
  await guest.click('#select-files')
  await guest.check('.select-entry')
  for(const id of ['trash-section','delete-selection','restore-selection']) assert.ok(await guest.isHidden('#'+id))
  for(const [key,value] of original) assert.ok(objects.get(key)?.equals(value))
  assert.deepEqual(unexpected,[])
  console.log('Invitation en lecture seule et conservation S3 sans DELETE OK')
}finally{await browser.close()}
