// Exercise private provisioning through the visible Drive and independent OIDC
// clients. Never retain browser traces, screenshots, login bodies or SQL.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync,readdirSync,statSync} from 'node:fs'
import {join} from 'node:path'

const {chromium}=createRequire(new URL('../../tests/browser/package.json',import.meta.url))('playwright')
export async function driveFlow(drive,url,keys,restart){
  const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  const room='Atelier fictif 73421',title='Dossier privé 36928',text='Écriture témoin 65823'
  const ticket=n=>join(keys,'drive-v'+n+'.json')
  const read=file=>JSON.parse(readFileSync(file,'utf8'))
  const card=read(ticket(1)),other=read(ticket(2))
  const secrets=[room,title,text,'PRIVATE KEY',card.secret,other.secret,card.ticket,other.ticket]
  let phase='entrée',fault=false,space,doc,posts=0
  const kit=id=>join(keys,space,doc,id+'.json')
  const row=p=>p.locator('#team-docs li').filter({hasText:title+' 5'})
  const ready=(p,hasText='Prêt')=>p.locator('#team-status',{hasText}).waitFor()
  async function profile(path){
    const ctx=await browser.newContext({serviceWorkers:'block'})
    ctx.setDefaultTimeout(15000)
    ctx.on('weberror',()=>{fault=true})
    ctx.on('request',req=>{
      const target=new URL(req.url())
      if(target.hostname!=='127.0.0.1'||target.hash||
          secrets.some(secret=>req.url().includes(secret)||(req.postData()??'').includes(secret)))fault=true
      if(target.origin===url && target.search)fault=true
      if(target.pathname==='/append'){
        const {cipher,signature}=req.postDataJSON()
        if(!cipher || !signature)fault=true
        posts++
      }
    })
    const p=await ctx.newPage()
    await p.goto(path)
    return p
  }
  async function openDrive(){
    const p=await profile(drive+'/drive-lab.html')
    await p.locator('#drive:visible').waitFor()
    await p.click('#team-open')
    await p.locator('#team-ticket').waitFor()
    return p
  }
  async function openDoc(p){
    const [editor]=await Promise.all([p.context().waitForEvent('page'),row(p).locator('a').click()])
    await editor.waitForURL(url+'/team-axum')
    assert(await editor.evaluate(()=>!window.opener && !document.referrer))
    return editor
  }
  async function login(p,id,subject=id){
    await p.setInputFiles('#kit',kit(id))
    const [popup]=await Promise.all([p.context().waitForEvent('page'),p.click('#oidc-login')])
    const response=p.waitForResponse(url+'/login/finish')
    await popup.click('#'+subject)
    const result=await response
    if(subject!==id){
      assert.equal(result.status(),403)
      await p.locator('#kit:enabled').waitFor()
      assert(!await p.isVisible('#workspace'))
      return
    }
    assert.equal(result.status(),200)
    assert.equal((await result.json()).documentSlot,5)
    await p.locator('#editor').waitFor()
    assert.equal(await p.inputValue('#document-slot'),'5')
    assert.equal(await p.isEditable('#editor'),id!=='reader')
  }
  async function denied(origin,token,data){
    const result=await fetch(drive+'/drive-team',{method:'POST',redirect:'error',
      headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify(data)})
    assert.equal(result.status,403)
    await result.body?.cancel()
  }
  const checkText=p=>p.waitForFunction(value=>document.querySelector('#editor').value===value,text)
  try{
    assert.notEqual(card.ticket,other.ticket)
    await denied(url,card.ticket,{action:'list'})
    await denied(drive,'0'.repeat(64),{action:'list'})
    await denied(drive,card.ticket,{action:'list',owner:'v2'})
    const p=await openDrive()
    await p.setInputFiles('#team-ticket',ticket(2))
    await ready(p,'Accès refusé')
    assert(!await p.isVisible('#team-content'))
    await p.setInputFiles('#team-ticket',ticket(1))
    await ready(p)
    assert.equal(await p.locator('#team-space option').count(),0)
    phase='espace et membres'
    await p.fill('#team-space-name',room)
    await p.check('#team-alice')
    await p.check('#team-reader')
    await p.click('#team-create')
    await p.locator('#team-space').waitFor()
    space=await p.inputValue('#team-space')
    assert.match(space,/^s_[a-f0-9]{32}$/)
    const channels=new Set()
    for(let slot=1;slot<=5;slot++){
      phase='document '+slot
      await p.fill('#team-doc-name',title+' '+slot)
      const published=p.waitForRequest(r=>r.url()===drive+'/drive-team'&&r.postDataJSON().action==='append')
      await p.click('#team-append')
      const body=(await published).postDataJSON()
      await p.locator('#team-docs li').filter({hasText:title+' '+slot}).waitFor()
      assert.equal(body.space,space)
      doc=body.doc
      assert.match(doc,/^[a-f0-9]{64}$/)
      assert.deepEqual(readdirSync(join(keys,space,doc)).sort(),['admin.json','alice.json','reader.json'])
      const alice=read(kit('alice'))
      assert.equal(alice.documentSlot,slot)
      assert.equal(statSync(kit('alice')).mode&0o777,0o600)
      for(const field of ['keys','commentKeys','presenceKeys']){
        const key=alice[field][0][1]
        assert(!channels.has(key))
        channels.add(key)
        secrets.push(key)
      }
      await denied(drive,other.ticket,body)
    }
    phase='accès et écriture'
    const alice=await openDoc(p)
    await login(alice,'alice','bob')
    await login(alice,'alice')
    const reader=await profile(url+'/team-axum')
    await login(reader,'reader')
    await alice.fill('#editor',text)
    await checkText(reader)
    assert(posts>0)
    phase='isolation des Drives'
    await p.click('#team-lock')
    assert.equal(await p.locator('#team-docs li').count(),0)
    await p.click('#team-dismiss')
    await p.locator('#account').evaluate(el=>{el.selectedIndex=1;el.dispatchEvent(new Event('change'))})
    await p.click('#team-open')
    await p.setInputFiles('#team-ticket',ticket(2))
    await ready(p)
    assert.equal(await p.locator('#team-space option').count(),0)
    await Promise.all(browser.contexts().map(ctx=>ctx.close()))
    phase='reprise PostgreSQL'
    url=await restart()
    const fresh=await openDrive()
    await fresh.setInputFiles('#team-ticket',ticket(1))
    await ready(fresh)
    assert.equal(await fresh.locator('#team-space option:checked').textContent(),room)
    assert.equal(await fresh.locator('#team-docs li').count(),5)
    assert((await row(fresh).locator('code').textContent()).startsWith(space+'/'+doc+'/'))
    const restored=await openDoc(fresh)
    await login(restored,'reader')
    await checkText(restored)
    assert(!fault)
    console.log('Chromium Drive et Axum · espace, cinq documents, droits, refus, cloisonnement et reprise vérifiés')
  }catch(error){
    const line=error.stack?.match(/drive-flow\.mjs:(\d+)/)?.[1]
    throw Error('Échec Drive et Axum ('+phase+', ligne '+(line??'?')+')')
  }finally{await browser.close()}
}
