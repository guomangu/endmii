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
  for (const width of [1366, 360]) {
    const page = await browser.newPage({viewport:{width,height:768},serviceWorkers:'block'})
    page.on('pageerror', error => unexpected.push(error.message))
    await page.route('**/*', storage)
    await page.goto(base)
    const create = width === 1366
    if (create) await page.selectOption('#mode','create')
    const fields = {url:origin,region:'eu-west-4',accessKey:'example',secretKey:'example',
      username:'demo',password:'fictional-secret'}
    for (const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
    await page.click('#connect')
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
    await page.context().close()
  }
  assert.deepEqual(unexpected,[])
  assert.ok(objects.size > 0)
  for (const object of objects.values()) assert.ok(!object.includes(buffer) && !object.includes(filename))
  console.log('S3 simulé · création et import sur ordinateur, réouverture et téléchargement sur mobile')
} finally { await browser.close() }
