import assert from 'node:assert/strict'
import {request} from 'node:http'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {startInteractive} from '../team/interactive.mjs'

const app = await startInteractive()
const url = app.url
let browser
const failures = []
async function post(headers,body='{"action":"state"}') {
  return new Promise((resolve,reject)=>{
    const req = request(url+'/api',{method:'POST',headers,timeout:4000},res=>{
      res.resume()
      res.on('end',()=>resolve(res.statusCode))
    })
    req.on('timeout',()=>req.destroy(Error('Délai dépassé')))
    req.on('error',reject)
    req.end(body)
  })
}
try {
  browser = await chromium.launch()
  const page = await browser.newPage({viewport:{width:1280,height:850}})
  page.setDefaultTimeout(8000)
  page.on('pageerror',error=>failures.push(error.message))
  page.on('dialog',dialog=>dialog.accept())
  await page.route('**/*',route=>{
    if (new URL(route.request().url()).origin===url) return route.continue()
    failures.push('Appel externe')
    return route.abort()
  })
  const response = await page.goto(url+'/')
  assert.equal(response.status(),200)
  assert.match(response.headers()['cache-control'],/no-store/)
  assert.ok(response.headers()['content-security-policy'])
  await page.waitForFunction(()=>document.querySelector('#editor-0')?.disabled===false)
  const csrf = await page.locator('meta[name*="csrf" i]').getAttribute('content')
  assert.ok(csrf && csrf.length>=40 && csrf!=='__CSRF__')
  const headers = {'Content-Type':'application/json','X-CSRF-Token':csrf,Origin:url}
  assert.equal(await post(headers),200)
  assert.equal(await post({...headers,'Sec-Fetch-Site':'cross-site'}),403)
  assert.equal(await post(headers,'{"action":"state","action":"state"}'),400)
  for (const change of [{Host:'autre.invalid'}, {Origin:'https://autre.invalid'},
    {Origin:'null'}, {'X-CSRF-Token':'erreur'}])
    assert.equal(await post({...headers,...change}),403)
  assert.equal(await post({Origin:url,'Content-Type':'application/json'}),403)
  assert.equal(await post({'X-CSRF-Token':csrf,'Content-Type':'application/json'}),403)
  assert.equal(await post({...headers,'Content-Type':'text/plain'}),415)
  assert.equal(await post(headers,'{"action":"state","inconnu":1}'),400)
  assert.equal(await post(headers,'x'.repeat(270000)),413)
  for (const file of ['/session.mjs','/relay.mjs','/api','/../team/client.mjs']) {
    const rejected = await fetch(url+file)
    assert.ok(rejected.status>=400)
    await rejected.body.cancel()
  }

  async function values(expected) {
    await page.waitForFunction(texts=>texts.every((value,i)=>
      document.querySelector('#editor-'+i).value===value),expected)
  }
  const text = 'Projet fictif 🌿'
  await page.fill('#editor-0',text)
  await values([text,text,text])
  assert.equal(await post(headers,JSON.stringify({action:'edit',index:0,before:'',text:'périmé'})),409)
  await page.click('#toggle-1')
  await page.fill('#editor-1',text+' hors ligne')
  await page.fill('#editor-0','Début · '+text)
  await values(['Début · '+text,text+' hors ligne','Début · '+text])
  await page.click('#toggle-1')
  const merged = 'Début · '+text+' hors ligne'
  await values([merged,merged,merged])
  await page.click('#toggle-2')
  const privateCopy = merged+' copie privée'
  await page.fill('#editor-2',privateCopy)
  await page.click('#revoke-2')
  await page.waitForFunction(()=>{
    const area = document.querySelector('#editor-2')
    return area.readOnly && area.closest('section').dataset.mode==='revoked' && document.querySelector('#epoch').textContent.endsWith('2')
  })
  assert.equal(await post(headers,JSON.stringify({action:'edit',index:2,before:privateCopy,text:'refus'})),403)
  const final = merged+' suite'
  await page.fill('#editor-1',final)
  await values([final,final,privateCopy])
  const [download] = await Promise.all([page.waitForEvent('download'),page.click('#export-2')])
  assert.equal(await readFile(await download.path(),'utf8'),privateCopy)
  await page.setViewportSize({width:375,height:800})
  await page.reload()
  await values([final,final,privateCopy])
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.deepEqual(failures,[])
  console.log('Chromium',browser.version(),'trois éditeurs, reprise, révocation, export privé et garde HTTP OK')
} finally {
  try { await browser?.close() }
  finally { await app.close() }
}
