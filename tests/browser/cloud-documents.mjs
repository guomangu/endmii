import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'

const browser = await chromium.launch()
const url = 'https://documents.invalid/documents/index.html'
const original = Buffer.from('\uFEFF# Exemple\r\nÉté\nFin\r')
const edited = Buffer.from('\uFEFF# Exemple\r\nÉté 🌿\nFin\r')
const normalized = '# Exemple\nÉté 🌿\nFin\n'
const archivePassword = 'archive-test-012345'
const errors = []

async function profile(width) {
  const context = await browser.newContext({viewport:{width,height:820},serviceWorkers:'block'})
  context.setDefaultTimeout(10000)
  await context.route('**/*',async route=>{
    const {origin,pathname} = new URL(route.request().url())
    if (origin !== 'https://documents.invalid' ||
        !/^\/(?:documents\/[a-z.-]+\.(?:html|css|js)|(?:crypto|argon2)\.js)$/.test(pathname)) {
      if (pathname!=='/favicon.ico') errors.push('Requête inattendue '+pathname)
      return route.abort()
    }
    const path = new URL('../../portable'+pathname,import.meta.url)
    await route.fulfill({path:path.pathname})
  })
  return context
}

async function unlock(context,password) {
  const page = await context.newPage()
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(url)
  await page.fill('#password',password)
  await page.click('#unlock')
  await page.waitForFunction(()=>!document.querySelector('#file').disabled && !document.querySelector('#file').closest('[hidden]'))
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  return page
}

async function download(page,button) {
  const [file] = await Promise.all([page.waitForEvent('download'),page.click(button)])
  return readFile(await file.path())
}

async function select(page) {
  await page.locator('#list button').first().click()
  await page.waitForFunction(()=>document.querySelector('#history').options.length>0)
}

try {
  const first = await profile(1280)
  let page = await unlock(first,'profil-source-test')
  await page.setInputFiles('#file',{name:'invalide.txt',mimeType:'text/plain',buffer:Buffer.from([255])})
  await page.waitForSelector('#status[data-error="true"]')
  assert.equal(await page.locator('#list button').count(),0)
  await page.setInputFiles('#file',{name:'essai.md',mimeType:'text/markdown',buffer:original})
  await page.waitForFunction(()=>document.querySelector('#editor').value.includes('Été'))
  assert.deepEqual(await download(page,'#export'),original)
  await page.fill('#editor',normalized)
  await page.waitForFunction(()=>/brouillon.*(enregistr|conserv|sauvegard|appareil)/i.test(document.querySelector('#status').textContent))
  await page.close()
  page = await unlock(first,'profil-source-test')
  await select(page)
  await page.waitForFunction(text=>document.querySelector('#editor').value===text,normalized)
  await page.click('#save')
  await page.waitForFunction(()=>document.querySelector('#history').options.length===2)
  assert.deepEqual(await download(page,'#export'),edited)
  await page.click('summary')
  await page.fill('#archivePassword',archivePassword)
  const archive = await download(page,'#backup')
  for (const token of ['essai.md','Exemple',archivePassword]) assert.equal(archive.includes(token),false)
  await page.click('#lock')
  await page.waitForFunction(()=>document.querySelector('#editor').value==='')
  await first.close()

  const second = await profile(375)
  page = await unlock(second,'profil-destination-test')
  await page.click('summary')
  await page.fill('#archivePassword',archivePassword)
  await page.setInputFiles('#archiveFile',{name:'invalide.bin',mimeType:'application/octet-stream',buffer:archive.subarray(0,-1)})
  await page.waitForSelector('#status[data-error="true"]')
  assert.equal(await page.locator('#list button').count(),0)
  await page.fill('#archivePassword',archivePassword)
  await page.setInputFiles('#archiveFile',{name:'test.bin',mimeType:'application/octet-stream',buffer:archive})
  await select(page)
  await page.waitForFunction(text=>document.querySelector('#editor').value===text,normalized)
  assert.deepEqual(await download(page,'#export'),edited)
  await page.selectOption('#history',{index:1})
  await page.click('#restore')
  await page.waitForFunction(()=>document.querySelector('#history').options.length===3)
  assert.deepEqual(await download(page,'#export'),original)
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'brouillon, export, archive indépendante, restauration V0 OK')
} finally {
  await browser.close()
}
