import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {startSyncLab} from './sync-lab.mjs'

const app=await startSyncLab()
const browser=await chromium.launch()
const secret='mot de passe fictif'
const errors=[]
const origins=[new URL(app.url).origin,app.provider.baseUrl]
const note='Projet été.txt'
const initial='Version initiale'
const draft='<b>proposition personnelle</b>'
const current='Dernière modification'
const pages=new Set()
async function profile(width=1280){
  const page=await browser.newPage({viewport:{width,height:900}})
  pages.add(page)
  page.setDefaultTimeout(9000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',req=>{
    if(!origins.includes(new URL(req.url()).origin)) errors.push('Origine inattendue')
  })
  page.on('dialog',dialog=>dialog.accept())
  // Release an already received response only after lock has cleared the UI.
  await page.addInitScript(()=>{
    const request=window.fetch.bind(window)
    window.fetch=async(...args)=>{
      const response=await request(...args)
      if(window.pauseHead && response.url.endsWith('/head') && args[1]?.method==='GET'){
        window.pauseHead=false
        await new Promise(resolve=>window.resumeHead=resolve)
      }
      return response
    }
  })
  await page.goto(app.url)
  return page
}
async function login(page,password=secret){
  await page.fill('#password',password)
  await page.click('#unlock')
  if(password===secret) await page.locator('#editor').waitFor()
}
const value=(page,id,text)=>page.waitForFunction(([id,text])=>document.querySelector(id)?.value===text,[id,text])
async function open(page,text){
  await page.locator('#list button').filter({hasText:note}).first().click()
  await value(page,'#editor',text)
}
const versions=(page,n)=>page.waitForFunction(n=>document.querySelectorAll('#history option:not([data-branch="true"])').length===n,n)
async function edit(page,text){
  await page.fill('#editor',text)
  await page.click('#save')
}
async function download(page){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#download')])
  return readFile(await file.path(),'utf8')
}
try{
  const envelope=new URL('/envelope',app.url)
  const put={method:'PUT',body:Buffer.alloc(184),headers:{Origin:'https://other.invalid','If-None-Match':'*'}}
  assert.equal((await fetch(envelope,put)).status,403)
  const a=await profile()
  let b=await profile(390)
  await login(a)
  put.headers.Origin=origins[0]
  assert.equal((await fetch(envelope,put)).status,412)
  const wrapped=Buffer.from(await (await fetch(envelope)).arrayBuffer())
  assert.equal(wrapped.length,184)
  assert.equal(wrapped.includes(secret),false)
  await a.fill('#name',note)
  await a.fill('#editor',initial)
  await a.click('#create')
  await versions(a,1)
  await login(b,'mot de passe erroné')
  await b.locator('#unlock:enabled').waitFor()
  assert.equal(await b.locator('#editor').isVisible(),false)
  assert.equal(await b.locator('#list button').count(),0)
  await login(b)
  await open(b,initial)
  await edit(a,'Modification A')
  await versions(a,2)
  await edit(b,draft)
  await value(b,'#remote','Modification A')
  assert.equal(await b.inputValue('#editor'),draft)
  assert.equal(await b.locator('#compare').isVisible(),true)
  assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.equal(await download(b),draft)
  await edit(a,current)
  await versions(a,3)
  await b.click('#resolve')
  await value(b,'#remote',current)
  assert.equal(await b.inputValue('#editor'),draft)
  await a.click('#refresh')
  await versions(a,3)
  assert.equal(await a.inputValue('#editor'),current)
  await b.close()
  b=await profile()
  await login(b)
  await open(b,current)
  const branch=b.locator('#history option[data-branch=true]').first()
  await branch.waitFor({state:'attached'})
  await b.selectOption('#history',await branch.getAttribute('value'))
  await b.click('#preview')
  await value(b,'#editor',draft)
  await value(b,'#remote',current)
  await b.click('#keep')
  await b.locator('#list button').nth(1).waitFor()
  await versions(b,1)
  assert.equal(await download(b),draft)
  await open(b,current)
  await b.selectOption('#history',await branch.getAttribute('value'))
  await b.click('#preview')
  await value(b,'#editor',draft)
  await b.click('#resolve')
  await versions(b,4)
  await a.click('#refresh')
  await value(a,'#editor',draft)
  await versions(a,4)
  assert.equal(await a.locator('#editor b').count(),0)
  await a.evaluate(()=>window.pauseHead=true)
  await a.click('#refresh')
  await a.waitForFunction(()=>!!window.resumeHead)
  await a.click('#lock')
  await a.evaluate(()=>window.resumeHead())
  await login(a)
  await open(a,draft)
  await a.click('#lock')
  await a.locator('#password').waitFor()
  assert.equal(await a.inputValue('#editor'),'')
  assert.equal(await a.inputValue('#remote'),'')
  assert.equal(await a.locator('#list button').count(),0)
  for(const {bytes} of app.provider.objects.values()){
    for(const token of [note,draft,initial,secret,current]) assert.equal(bytes.includes(token),false)
  }
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'conflits, comparaison périmée, récupération, copie et verrouillage OK')
}catch(error){
  for(const page of pages) if(!page.isClosed()) console.error((await page.locator('body').innerText()).slice(0,800))
  console.error(errors)
  throw error
}finally{
  await browser.close()
  await app.close()
}
