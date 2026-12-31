// Chromium profiles are discarded on both sides of the handoff.
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {readFileSync,existsSync} from 'node:fs'
import assert from 'node:assert/strict'
import {recoveryPdf} from './pdf-flow.mjs'
import {recoveryProject} from './recovery-project.mjs'
const {chromium}=createRequire(new URL('../../tests/browser/package.json',import.meta.url))('playwright')
const spaceName='Atelier des Alpes',names=['Planification','Dossier PDF']
const hash=path=>createHash('sha256').update(readFileSync(path)).digest('hex')
export async function exerciseDrive(drive,relay,keys,files,previous){
  const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  let phase='ouverture',fault=false
  try{
    const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1280,height:850}})
    ctx.setDefaultTimeout(20000)
    ctx.on('weberror',()=>{fault=true})
    const folder='Sources 731'
    const secrets=[folder,spaceName,...names,'PRIVATE KEY','%PDF-','TEXTE_PDF_PRIVE_825','Annotation privée 862','FICHIER_LIE_731','FICHIER_LIE_732']
    ctx.on('request',req=>{
      const target=new URL(req.url())
      if(target.hostname!=='127.0.0.1' || target.hash ||
          secrets.some(value=>req.url().includes(value)||(req.postData()??'').includes(value)))fault=true
    })
    const p=await ctx.newPage()
    await p.goto(drive+'/drive-lab.html')
    await p.click('#team-open')
    const card=keys+'/drive-v1.json'
    secrets.push(JSON.parse(readFileSync(card)).secret)
    await p.setInputFiles('#team-ticket',card)
    await p.locator('#team-status',{hasText:'Prêt'}).waitFor()
    const row=name=>p.locator('#team-docs li').filter({hasText:name})
    if(!previous){
      await p.fill('#team-space-name',spaceName)
      for(const id of ['alice','bob'])await p.check('#team-'+id)
      await p.click('#team-create')
      await p.locator('#team-space').waitFor()
      for(const name of names){
        await p.fill('#team-doc-name',name)
        await p.click('#team-append')
        await row(name).waitFor()
      }
    }
    assert.equal(await p.innerText('#team-space option:checked'),spaceName)
    const space=await p.inputValue('#team-space')
    const kitDir=async name=>{
      const prefix=(await row(name).locator('code').textContent()).split('/').slice(0,-1).join('/')
      assert(prefix.startsWith(space+'/'))
      return keys+'/'+prefix
    }
    async function login(name,id,denied=false){
      const [tab]=await Promise.all([ctx.waitForEvent('page'),row(name).locator('a').click()])
      await tab.waitForURL(relay+'/team-axum')
      const file=denied?{name:'ancien.json',mimeType:'application/json',buffer:previous.revoked}:
        await kitDir(name)+'/'+id+'.json'
      await tab.setInputFiles('#kit',file)
      const [popup]=await Promise.all([ctx.waitForEvent('page'),tab.click('#oidc-login')])
      const result=tab.waitForResponse(relay+'/login/finish')
      await popup.click('#'+id)
      const response=await result
      assert.equal(response.status(),denied?403:200)
      if(denied){
        assert(!await tab.isVisible('#workspace'))
        await tab.close()
        return
      }
      assert.equal((await response.json()).epoch,previous?2:1)
      await tab.locator('#workspace').waitFor()
      return tab
    }
    const linked=files+'/linked.txt',pdf=files+'/original.pdf'
    if(previous){
      phase='refus après retrait'
      assert.equal(space,previous.space)
      assert(previous.pdf===hash(pdf) && previous.linked===hash(linked))
      assert.equal(await p.locator('#team-target option[value=bob]').count(),0)
      for(const name of names)assert(!existsSync(await kitDir(name)+'/bob.json'))
      await login(names[0],'bob',true)
    }
    phase='classement du PDF'
    const pdfRow=row(names[1])
    if(!previous){
      await pdfRow.locator('.team-folder').fill(folder)
      await pdfRow.locator('.team-move').click()
    }
    await pdfRow.locator('small',{hasText:folder+' · Version 2'}).waitFor()
    phase='projet'
    const id=previous?'alice':'admin'
    await recoveryProject(await login(names[0],id),linked,!!previous)
    phase='annotations'
    await recoveryPdf(await login(names[1],id),pdf,!!previous)
    if(!previous){
      phase='rotation'
      const revoked=readFileSync(await kitDir(names[0])+'/bob.json')
      await p.selectOption('#team-target','bob')
      await p.selectOption('#team-role','remove')
      p.once('dialog',dialog=>dialog.accept())
      await p.click('#team-change')
      await p.locator('#team-members',{hasText:'Époque 2'}).waitFor()
      assert(!fault)
      return {space,revoked,pdf:hash(pdf),linked:hash(linked)}
    }
    assert(!fault)
  }catch(error){
    const line=error.stack?.match(/(recovery-browser|recovery-project|pdf-flow)\.mjs:(\d+)/)
    throw Error('Reprise Chromium refusée · '+phase+' · '+(line?.[0]??'?'))
  }finally{await browser.close()}
}
