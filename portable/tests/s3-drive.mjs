import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'

const base = 'http://127.0.0.1:1420/portable/'
const origin = 'https://demo.s3.eu-west-4.example.invalid'
const objects = new Map()
const unexpected = []

// Only the subset of S3 used by the direct connection. No credentials or external I/O.
async function storage(route) {
  const request = route.request()
  const url = new URL(request.url())
  if (request.url().startsWith(base) && request.method() === 'GET') return route.continue()
  if (url.origin !== origin || !['GET','PUT'].includes(request.method())) {
    unexpected.push(request.method())
    return route.abort()
  }
  const reply = (status, body = '') => route.fulfill({status, body, headers:{'access-control-allow-origin':'*'}})
  const prefix = url.searchParams.get('prefix')
  if (prefix !== null) {
    const keys = [...objects.keys()].filter(key => key.startsWith(prefix))
    return reply(200, '<ListBucketResult><Prefix>'+prefix+'</Prefix><IsTruncated>false</IsTruncated>'+
      '<KeyCount>'+keys.length+'</KeyCount>'+keys.map(key => '<Contents><Key>'+key+'</Key></Contents>').join('')+
      '</ListBucketResult>')
  }
  const key = url.pathname.slice(1)
  if (request.method() === 'PUT') {
    if (objects.has(key)) return reply(412)
    objects.set(key, request.postDataBuffer())
    return reply(200)
  }
  return objects.has(key) ? reply(200, objects.get(key)) : reply(404)
}

const browser = await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
const filename = 'Rapport annuel.txt'
const buffer = Buffer.from('Une note confidentielle de démonstration')
try {
  for (const width of [1366, 320]) {
    const page = await browser.newPage({viewport:{width,height:768},serviceWorkers:'block'})
    page.on('pageerror', error => unexpected.push(error.message))
    await page.route('**/*', storage)
    await page.goto(base)
    const create = width === 1366
    if (create) await page.selectOption('#mode','create')
    const fields = {url:origin,region:'eu-west-4',accessKey:'example',secretKey:'example',
      username:'demo',password:'fictional-secret'}
    for (const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
    let release
    if(!create){
      const first=[...objects.keys()].find(key=>key.includes('/journal/'))
      const barrier=new Promise(resolve=>{release=resolve})
      await page.route(origin+'/'+first,async route=>{await barrier;await route.fallback()},{times:1})
    }
    await page.click('#connect')
    if(!create){
      try{
        const early=page.locator('#early-folders button').filter({hasText:'Archives'})
        await early.waitFor({timeout:15000})
        assert.ok(await page.isHidden('#drive'))
        await early.click()
        assert.equal(await page.textContent('#early-title'),'Archives')
      }finally{release()}
      await page.locator('#drive').waitFor()
      assert.equal(await page.textContent('#heading'),'Archives')
      assert.ok(await page.isHidden('#folder-preview'))
      await page.click('#crumbs button')
    }
    if (create) {
      await page.check('#ack')
      await page.click('#continue')
      await page.click('#import-toggle')
      const chooser = page.waitForEvent('filechooser')
      await page.click('#upload-files')
      await (await chooser).setFiles({name:filename,mimeType:'text/plain',buffer})
    }
    const row = page.locator('.entry').filter({hasText:filename})
    await row.waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (!create) {
      await row.getByRole('button',{name:'Actions · '+filename}).click()
      const pending = page.waitForEvent('download')
      await row.getByRole('button',{name:'Télécharger'}).click()
      const download = await pending
      assert.equal(download.suggestedFilename(),filename)
      assert.deepEqual(await readFile(await download.path()),buffer)
    }
    await checkClipboard(page,row,create)
    await page.context().close()
  }
  assert.deepEqual(unexpected,[])
  assert.ok(objects.size > 0)
  for (const object of objects.values()) assert.ok(!object.includes(buffer) && !object.includes(filename))
  console.log('S3 simulé · création et import sur ordinateur, réouverture et téléchargement sur mobile')
} finally { await browser.close() }

async function checkClipboard(page,row,desktop) {
  const folder=page.locator('.entry .open').filter({hasText:'Archives'})
  const result=page.locator('#clipboard-result')
  const clipboard=page.locator('#clipboard')
  const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  if(desktop){
    if(!await page.isVisible('#mkdir')) await page.click('#import-toggle')
    await page.click('#mkdir')
    await page.fill('#folder-name','Archives')
    await page.click('#new-folder .primary')
    await folder.waitFor()
    await page.click('#select-files')
    await row.locator('.select-entry').check()
    await page.focus('#search')
    await page.keyboard.press('Control+c')
    assert.ok(await clipboard.isHidden())
    await page.focus('#copy-selection')
    await page.keyboard.press('Control+c')
    await clipboard.waitFor()
    await folder.click()
    assert.match(await page.textContent('#clipboard-status'),/Archives/)
    // Block the first synthetic write to check continuity while paste is in flight.
    await page.evaluate(()=>{
      const fetch=window.fetch
      let release
      const wait=new Promise(resolve=>{release=resolve})
      window.resumePaste=release
      window.fetch=async(...args)=>{
        if(args[1]?.method==='PUT'){
          window.fetch=fetch
          document.body.dataset.pasting='true'
          await wait
        }
        return fetch(...args)
      }
    })
    await page.keyboard.press('Control+v')
    await page.waitForSelector('body[data-pasting=true]')
    await page.locator('#clipboard-progress').waitFor()
    await page.evaluate(()=>document.getElementById('add').click())
    assert.ok(await page.isVisible('#drive'))
    assert.ok(await page.isVisible('#account-wait'))
    await page.evaluate(()=>window.resumePaste())
    await result.filter({hasText:'Copie terminée'}).waitFor()
    assert.ok(await page.isHidden('#clipboard-progress'))
    await page.getByRole('button',{name:'Actualiser la vue'}).click()
    await page.locator('#status').filter({hasText:'Liste actualisée'}).waitFor()
    assert.equal(await page.textContent('#heading'),'Archives')
    await row.waitFor()
    await fits()
    await page.click('#select-files')
    await row.locator('.select-entry').check()
    await page.focus('#cut-selection')
    await page.keyboard.press('Control+x')
    await clipboard.waitFor()
    await page.click('#cancel-paste')
    assert.ok(await clipboard.isHidden())
  }else{
    await folder.click()
    await row.locator('.more').click()
    await row.locator('.copy-entry').click()
    await fits()
    await page.click('#cancel-paste')
    await row.locator('.more').click()
    await row.locator('.cut-entry').click()
    await page.click('#crumbs button')
    await fits()
    await page.click('#paste-here')
    await result.filter({hasText:'Déplacement terminé'}).waitFor()
    await page.locator('.entry .open').filter({hasText:'Rapport annuel (2).txt'}).waitFor()
    await row.waitFor()
    await page.click('#select-files')
    await page.check('#select-all')
    await page.click('#copy-selection')
    assert.match(await page.textContent('#clipboard-status'),/^3 éléments/)
    await fits()
    assert.ok(await page.evaluate(()=>![localStorage,sessionStorage].some(s=>JSON.stringify(s).includes('Rapport annuel'))))
    await page.evaluate(()=>document.getElementById('lock-all').click())
    await page.locator('#access').waitFor()
    assert.equal(await page.textContent('#clipboard-status'),'')
  }
}
