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

// Inspecter clés, chaînes et octets réels, y compris les vues typées.
async function inspectStorage(page,expectDraft) {
  const counts = await page.evaluate(async ({tokens}) => {
    const open = indexedDB.open('guuu-documents-local-v1')
    const request = req => new Promise((resolve,reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const db = await request(open)
    const decoder = new TextDecoder()
    function inspect(value) {
      if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) value = decoder.decode(value)
      if (typeof value === 'string' && tokens.some(token => value.includes(token)))
        throw Error('Marqueur en clair dans IndexedDB')
      if (value && typeof value === 'object')
        for (const [key,item] of Object.entries(value)) { inspect(key); inspect(item) }
    }
    const counts = {}
    try {
      for (const name of db.objectStoreNames) {
        inspect(name)
        const store = db.transaction(name).objectStore(name)
        const [keys,rows] = await Promise.all([request(store.getAllKeys()),request(store.getAll())])
        inspect(keys)
        inspect(rows)
        counts[name] = rows.length
      }
    } finally { db.close() }
    return counts
  },{tokens:['essai.md','Exemple','Été','Branche parallèle',archivePassword,
    'profil-source-test','profil-destination-test']})
  assert.equal(counts.profile,1)
  assert.ok(counts.objects > 0)
  assert.equal(counts.drafts,expectDraft ? 1 : 0)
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
  await inspectStorage(page,true)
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
  const revisions = await page.locator('#history option').evaluateAll(items=>items.map(o=>o.value))
  await inspectStorage(page,false)
  await page.fill('#archivePassword',archivePassword)
  await page.click('#lock')
  await page.waitForFunction(()=>document.querySelector('#editor').value==='')
  assert.equal(await page.inputValue('#archivePassword'),'')
  assert.equal(await page.inputValue('#password'),'')
  assert.equal(await page.locator('#list button, #history option').count(),0)
  assert.equal(await page.isVisible('#workspace'),false)
  assert.ok(!(await page.textContent('body')).includes('essai.md'))
  await first.close()

  const second = await profile(375)
  page = await unlock(second,'profil-destination-test')
  await page.click('summary')
  await page.fill('#archivePassword',archivePassword)
  await page.setInputFiles('#archiveFile',{name:'invalide.bin',mimeType:'application/octet-stream',buffer:archive.subarray(0,-1)})
  await page.waitForSelector('#status[data-error="true"]')
  assert.equal(await page.locator('#list button').count(),0)
  await page.fill('#archivePassword',archivePassword)
  const file = {name:'test.bin',mimeType:'application/octet-stream',buffer:archive}
  const start = performance.now()
  await page.setInputFiles('#archiveFile',file)
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Archive restaurée')
  const restoreMs = Math.round(performance.now()-start)
  await select(page)
  await page.waitForFunction(text=>document.querySelector('#editor').value===text,normalized)
  assert.deepEqual(await download(page,'#export'),edited)
  assert.deepEqual(await page.locator('#history option').evaluateAll(items=>items.map(o=>o.value)),revisions)
  assert.equal(await page.textContent('#title'),'essai.md')
  await inspectStorage(page,false)
  await page.selectOption('#history',{index:1})
  await page.click('#restore')
  await page.waitForFunction(()=>document.querySelector('#history').options.length===3)
  assert.deepEqual(await download(page,'#export'),original)
  // V2 n'existe pas dans l'archive. Sa survie est vérifiée après réouverture.
  await page.fill('#archivePassword',archivePassword)
  await page.setInputFiles('#archiveFile',file)
  await page.waitForSelector('#status[data-error="true"]')
  await page.close()
  page = await unlock(second,'profil-destination-test')
  await select(page)
  assert.equal(await page.locator('#history option').count(),3)
  assert.deepEqual(await download(page,'#export'),original)
  const other = await unlock(second,'profil-destination-test')
  await select(other)
  await page.fill('#editor',normalized)
  await page.click('#save')
  await page.waitForFunction(()=>document.querySelector('#history').options.length===4)
  await other.fill('#editor','Branche parallèle')
  await other.click('#save')
  await other.waitForFunction(()=>document.querySelector('#status').textContent.includes('Conflit de versions'))
  assert.equal(await other.locator('#history option').count(),5)
  assert.match(await other.locator('#history option').last().textContent(),/Branche/)
  assert.equal(await other.inputValue('#editor'),'Branche parallèle')
  assert.deepEqual(await download(page,'#export'),edited)
  await inspectStorage(other,true)
  // Relire les deux révisions chiffrées indépendamment du brouillon affiché.
  const branch = await other.locator('#history option').last().getAttribute('value')
  const persisted = await other.evaluate(async revision => {
    const {openLocal} = await import('./local.js')
    const {openDocuments} = await import('./documents.js')
    const local = await openLocal('profil-destination-test')
    const docs = openDocuments(local)
    try {
      const [{id}] = await docs.list()
      return [Array.from(await docs.exportBytes(id)),Array.from(await docs.exportBytes(id,revision))]
    } finally { docs.lock(); await local.close() }
  },branch)
  assert.deepEqual(Buffer.from(persisted[0]),edited)
  assert.equal(new TextDecoder().decode(Buffer.from(persisted[1])),'Branche parallèle')
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({restoreMs,verifiedVersions:2,lostBytes:0,archiveBytes:archive.length}))
  console.log('Chromium',browser.version(),'brouillon, export, archive indépendante, restauration V0 OK')
} finally {
  await browser.close()
}
