// Only use the visible OIDC flow. Never persist screenshots, tokens or wire data.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

const {chromium}=createRequire(new URL('../../tests/browser/package.json',import.meta.url))('playwright')
const paragraph='Paragraphe 8243',title='Titre 3742',cell='Cellule 3524'
const name='Atelier 9574',first='Tâche 8594',local='Copie 8428',remote='Édition 9127'
const comment='Discussion 6743',event='Réunion 4683',date='2032-04-18'
const field=(page,key)=>page.locator('#rich-editor .rich-'+key).first()
const card=(page,label,view='board')=>page.locator('#project-'+view+' button[data-id]',{hasText:label})
const saved=page=>page.locator('#project-form').waitFor({state:'hidden'})
async function verifyViews(page,label,id){
  for(const view of ['board','mine','calendar']){
    const task=card(page,label,view)
    await task.waitFor()
    assert.equal(await task.getAttribute('data-id'),id)
  }
}
async function lock(page){
  await page.click('#close')
  await page.locator('#kit:enabled').waitFor()
  assert(!await page.isVisible('#workspace'))
  for(const selector of ['#rich-blocks','#rich-title','#project-panel'])assert.equal(await page.textContent(selector),'')
  assert.equal(await page.locator('#rich-blocks textarea,#project-panel input').count(),0)
}

export async function structured(url,keys,kind){
  assert(['project','rich'].includes(kind))
  const browser=await chromium.launch()
  const secret=[paragraph,title,cell,name,first,local,remote,comment,event,date,'PRIVATE KEY']
  const path=id=>join(keys,id+'-1.json')
  const authors=new Set()
  let initialized=false,fault=false
  for(const id of ['alice','bob','reader','admin']){
    const kit=JSON.parse(readFileSync(path(id),'utf8'))
    assert(!Object.hasOwn(kit,'token'))
    for(const ring of [kit.keys,kit.commentKeys,kit.presenceKeys])secret.push(...ring.map(([,key])=>key))
  }
  async function login(page,id){
    await page.setInputFiles('#kit',path(id))
    const [popup]=await Promise.all([page.context().waitForEvent('page'),page.click('#oidc-login')])
    const finished=page.waitForResponse(url+'/login/finish')
    await popup.click('#'+id)
    assert.equal((await finished).status(),200)
    await page.locator('#workspace').waitFor()
    assert.equal(await page.isVisible('#pdf-start'),id!=='reader' && !initialized)
    assert.equal(await page.isVisible('#transfer'),id!=='reader' && !initialized)
    for(const selector of ['#invites','#admin'])assert(!await page.isVisible(selector))
  }
  async function profile(id){
    const ctx=await browser.newContext()
    ctx.setDefaultTimeout(15000)
    ctx.on('weberror',()=>{fault=true})
    ctx.on('request',req=>{
      const target=new URL(req.url())
      const body=req.postData()??''
      if(target.hostname!=='127.0.0.1'||target.hash||(target.origin===url && target.search)||
         secret.some(v=>body.includes(v)||req.url().includes(v)))fault=true
      if(target.pathname==='/initialize'||target.pathname==='/append'){
        const message=req.postDataJSON()
        if(!message.cipher||!message.signature||message.device!==id)fault=true
        if(target.pathname==='/initialize')initialized=true
        authors.add(id)
      }
    })
    const page=await ctx.newPage()
    const response=await page.goto(url+'/team-axum')
    const csp=await response.headerValue('content-security-policy')
    for(const directive of ["connect-src 'self'","default-src 'none'","frame-ancestors 'none'"])
      assert(csp.split(';').map(part=>part.trim()).includes(directive))
    await login(page,id)
    return page
  }
  try{
    const [admin,a,b]=await Promise.all(['admin','alice','bob'].map(profile))
    if(kind==='rich'){
      await admin.click('#rich-init')
      await field(admin,'paragraph').fill(paragraph)
      for(const block of ['heading','list','table'])await admin.click('#rich-add-'+block)
      await Promise.all([a,b].map(p=>field(p,'cell').waitFor()))
      assert.equal(await field(b,'paragraph').inputValue(),paragraph)
      await b.context().setOffline(true)
      await field(b,'paragraph').fill(paragraph+' 🌿')
      await b.locator('#pending[data-durable="true"]').waitFor({state:'attached'})
      await field(a,'paragraph').fill('Début '+paragraph)
      await field(admin,'heading').fill(title)
      await field(a,'cell').fill(cell)
      const value=(page,key,text)=>page.waitForFunction(([key,text])=>
        document.querySelector('#rich-editor .rich-'+key)?.value===text,[key,text])
      await value(admin,'paragraph','Début '+paragraph)
      await value(admin,'cell',cell)
      assert.equal(await field(b,'paragraph').inputValue(),paragraph+' 🌿')
      await b.context().setOffline(false)
      const verify=page=>Promise.all([value(page,'paragraph','Début '+paragraph+' 🌿'),
        value(page,'heading',title),value(page,'cell',cell)])
      await Promise.all([admin,a,b].map(verify))
      const reader=await profile('reader')
      await verify(reader)
      assert(!await field(reader,'paragraph').isEditable())
      assert(!await reader.isVisible('#rich-add-heading'))
      await lock(a)
      await login(a,'alice')
      await verify(a)
    }else{
      await admin.click('#project-create summary')
      await admin.fill('#project-name',name)
      await admin.click('#project-init')
      await admin.click('#project-new')
      await admin.fill('#project-title',first)
      await admin.selectOption('#project-assignee','alice')
      await admin.selectOption('#project-status','doing')
      await admin.fill('#project-due',date)
      await admin.click('#project-save')
      await saved(admin)
      const id=await card(a,first).getAttribute('data-id')
      assert(id)
      await verifyViews(a,first,id)
      await card(a,first,'calendar').click()
      await a.fill('#project-title',local)
      await card(b,first).click()
      await b.fill('#project-title',remote)
      await b.click('#project-save')
      await saved(b)
      await a.locator('#project-conflict',{hasText:remote}).waitFor()
      assert.equal(await a.inputValue('#project-title'),local)
      assert(!await a.isVisible('#project-save'))
      await a.click('#project-copy')
      await saved(a)
      const copy=await card(a,local).getAttribute('data-id')
      assert(copy && copy!==id)
      await verifyViews(a,remote,id)
      await verifyViews(a,local,copy)
      await a.locator('#project-board .project-row',{hasText:remote}).locator('.project-right').press('Enter')
      await card(admin,remote).filter({hasText:'Terminée'}).waitFor()
      await card(a,local).click()
      await a.fill('#project-comment',comment)
      await a.click('#project-comment-send')
      const discussion=page=>page.locator('#project-comments li',{hasText:'alice · '+comment}).waitFor()
      await discussion(a)
      await a.click('#project-cancel')
      const month=async page=>{
        await page.fill('#agenda-month','2032-04')
        await page.dispatchEvent('#agenda-month','change')
      }
      await month(a)
      await a.click('#agenda-new')
      await a.fill('#agenda-title',event)
      await a.fill('#agenda-start',date+'T09:00')
      await a.fill('#agenda-end',date+'T10:00')
      await a.click('#agenda-save')
      await a.locator('#agenda-message',{hasText:'Agenda enregistré'}).waitFor()
      const meeting=page=>page.locator('.agenda-event[data-uid]',{hasText:event}).waitFor()
      await meeting(a)
      const reader=await profile('reader')
      await month(reader)
      await meeting(reader)
      await card(reader,local).click()
      await discussion(reader)
      for(const selector of ['#project-new','#project-save','#project-comment-send','#agenda-new'])
        assert(!await reader.isVisible(selector))
      assert(!await reader.isEditable('#project-title'))
      await lock(a)
      await login(a,'alice')
      await verifyViews(a,remote,id)
      await verifyViews(a,local,copy)
      await month(a)
      await meeting(a)
      await card(a,local).click()
      await discussion(a)
    }
    assert(initialized && authors.has('alice') && authors.has('bob') && !authors.has('reader'))
    assert(!fault)
    console.log('Chromium Axum ·',kind,'concurrence, droits, fermeture et réouverture vérifiés')
  }catch(error){
    const line=error.stack?.match(/structured-flow\.mjs:(\d+)/)?.[1]
    throw Error('Échec Axum '+kind+' ligne '+(line??'?'))
  }finally{await browser.close()}
}
