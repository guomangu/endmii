// The two origins exchange only files explicitly downloaded through the UI.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {startSyncLab} from '../../tests/browser/sync-lab.mjs'

const {chromium}=createRequire(new URL('../../tests/browser/package.json',import.meta.url))('playwright')
const password='Coffre fictif 875143',outward='Aller fictif 905186',back='Retour fictif 351732'
const status=(page,id,hasText)=>page.locator('#'+id,{hasText}).waitFor()
const upload=buffer=>({name:'copie.guuu',mimeType:'application/octet-stream',buffer})
async function download(page,team){
  const input=team?'#rich-export-password':'#team-password'
  await page.fill(input,team?back:outward)
  const [file]=await Promise.all([page.waitForEvent('download'),page.click(team?'#rich-export':'#team-export')])
  assert.equal(await page.inputValue(input),'')
  assert(file.suggestedFilename().endsWith('.guuu'))
  return readFile(await file.path())
}
async function preview(page,buffer,team,invalid=false){
  const prefix=team?'transfer':'team'
  await page.setInputFiles('#'+prefix+'-file',upload(buffer))
  const input=team?'#transfer-password':'#team-import-password'
  await page.fill(input,team || invalid?outward:back)
  await page.click('#'+prefix+'-preview')
  await status(page,team?'transfer-status':'team-import-status',
    invalid?/illisible|incompatible/:team?/Aperçu privé · Document 1/:/Vérifiez le contenu/)
  assert.equal(await page.inputValue(input),'')
  assert.equal(await page.isVisible('#'+prefix+'-confirm'),!invalid)
  return page.inputValue('#'+prefix+'-text')
}

async function roundTrip(browser,url,keys,rich){
  const lab=await startSyncLab()
  const name=rich?'TitreSource904.guuu.json':'TitreSource821.md'
  const title='TitreRiche301',text=rich?'ContenuRiche723':'## ContenuMarkdown812'
  const edited=text+' · Modification697'
  const sensitive=[password,outward,back,name,title,text,edited,'PRIVATE KEY']
  const contexts=[]
  let fault=false,initializations=0
  const selector=rich?'.rich-paragraph':'#editor'
  const shows=(page,value)=>page.waitForFunction(([selector,value])=>
    document.querySelector(selector)?.value===value,[selector,value])
  async function pageAt(origin,clock=false){
    const ctx=await browser.newContext()
    contexts.push(ctx)
    ctx.setDefaultTimeout(15000)
    ctx.on('weberror',()=>{fault=true})
    ctx.on('request',req=>{
      const u=new URL(req.url()),body=req.postDataBuffer()
      if(u.hostname!=='127.0.0.1'||u.protocol!=='http:'||u.hash||
        sensitive.some(v=>body?.includes(v)||req.url().includes(v)))fault=true
      if(u.origin===url && u.pathname==='/initialize'){
        initializations++
        const packet=req.postDataJSON()
        if(!packet.cipher||!packet.signature||packet.v!==(rich?3:2))fault=true
      }
    })
    const page=await ctx.newPage()
    page.on('dialog',dialog=>dialog.accept())
    if(clock)await page.clock.install()
    await page.goto(origin)
    return page
  }
  async function login(page,id){
    const path=join(keys,rich?'transfer-rich':'transfer-text',id+'-1.json')
    const kit=JSON.parse(await readFile(path,'utf8'))
    sensitive.push(kit.keys[0][1])
    await page.setInputFiles('#kit',path)
    const [popup]=await Promise.all([page.context().waitForEvent('page'),page.click('#oidc-login')])
    const finished=page.waitForResponse(url+'/login/finish')
    await popup.click('#'+id)
    assert.equal((await finished).status(),200)
    await page.locator('#workspace').waitFor()
  }
  try{
    assert.notEqual(new URL(lab.url).origin,url)
    const p=await pageAt(lab.url)
    await p.fill('#password',password)
    await p.click('#unlock')
    if(rich){
      await p.click('#new-rich')
      await p.fill('.rich-title',title)
      await p.click('.rich-add-paragraph')
    }
    await p.fill('#name',name)
    await p.fill(selector,text)
    await status(p,'status','Brouillon enregistré')
    await p.click('#create')
    await status(p,'status','Note créée')
    const revision=await p.inputValue('#history')
    assert.match(revision,/^[a-f0-9]{64}$/)
    const bytes=await download(p,false)
    const team=url+'/team-axum'
    const a=await pageAt(team),reader=await pageAt(team)
    await Promise.all([login(a,'alice'),login(reader,'reader')])
    assert(!await reader.isVisible('#transfer'))
    const corrupt=Buffer.from(bytes)
    corrupt[corrupt.length-1]^=1
    assert.equal(await preview(a,corrupt,true,true),'')
    if(!rich){
      const other=await pageAt(team,true)
      await login(other,'bob')
      assert.equal(await preview(other,bytes,true),text)
      await other.clock.fastForward(301000)
      await status(other,'status','Session expirée')
      assert.equal(await other.inputValue('#transfer-text'),'')
      assert(!await other.isVisible('#workspace'))
    }
    assert((await preview(a,bytes,true)).includes(text))
    assert.equal(await a.textContent('#transfer-name'),name)
    assert.equal(await a.textContent('#transfer-revision'),revision)
    assert.equal(initializations,0)
    await a.click('#transfer-confirm')
    // Both editors can render the text before the sender finishes syncing comments.
    await Promise.all([shows(a,text),shows(reader,text),status(a,'transfer-status','Copie partagée.')])
    assert.equal(initializations,1)
    assert(!await reader.isEditable(selector))
    assert(!await reader.isVisible('#rich-export'))
    assert(!await a.isVisible('#transfer'))
    await a.fill(selector,edited)
    await shows(reader,edited)
    await a.click('#close')
    await a.locator('#kit:enabled').waitFor()
    await login(a,'alice')
    await shows(a,edited)
    await a.locator('#provenance').waitFor()
    assert.equal(await a.textContent('#source-name'),name)
    assert.equal(await a.textContent('#source-revision'),revision)
    const returned=await download(a,true)
    for(const value of sensitive)assert(!bytes.includes(value)&&!returned.includes(value))
    assert.equal(await preview(p,bytes,false,true),'')
    assert.equal(await p.locator('#list button').count(),1)
    for(const message of ['Copie importée','Déjà importée']){
      assert((await preview(p,returned,false)).includes(edited))
      await p.click('#team-confirm')
      await status(p,'team-import-status',message)
      await shows(p,edited)
      if(rich)assert.equal(await p.inputValue('.rich-title'),title)
      else assert.equal(await p.inputValue('#name'),'Copie équipe.md')
      assert.equal(await p.locator('#list button').count(),2)
    }
    await p.locator('#list button',{hasText:name}).first().click()
    await shows(p,text)
    assert.equal(await p.inputValue('#history'),revision)
    assert(!fault)
  }finally{
    await Promise.all(contexts.map(ctx=>ctx.close()))
    await lab.close()
  }
}
export async function transferFlow(url,keys){
  const browser=await chromium.launch()
  try{
    for(const rich of [false,true]){
      try{await roundTrip(browser,url,keys,rich)}
      catch(error){
        const line=error.stack?.match(/transfer-flow\.mjs:(\d+)/)?.[1]
        throw Error('Échec transfert Axum '+(rich?'riche':'Markdown')+' ligne '+(line??'?'))
      }
    }
    console.log('Chromium Axum · transferts chiffrés Markdown et riche, expiration, provenance et dédoublonnage vérifiés')
  }finally{await browser.close()}
}
