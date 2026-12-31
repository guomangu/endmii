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
  const kit=(id,epoch=1)=>join(keys,space,epoch===1?'':'epoch-'+epoch,doc,id+'.json')
  let fifth=title+' 5'
  const row=p=>p.locator('#team-docs li').filter({hasText:fifth})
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
  async function login(p,id,subject=id,slot=5,epoch=1,access=subject!==id?'deny':id==='reader'?'reader':'editor'){
    await p.setInputFiles('#kit',kit(id,epoch))
    const [popup]=await Promise.all([p.context().waitForEvent('page'),p.click('#oidc-login')])
    const response=p.waitForResponse(url+'/login/finish')
    await popup.click('#'+subject)
    const result=await response
    if(access==='deny'){
      assert.equal(result.status(),403)
      await p.locator('#kit:enabled').waitFor()
      assert(!await p.isVisible('#workspace'))
      return
    }
    assert.equal(result.status(),200)
    const session=await result.json()
    assert.equal(session.documentSlot,slot)
    assert.equal(session.epoch,epoch)
    await p.locator('#editor').waitFor()
    assert.equal(await p.inputValue('#document-slot'),String(slot))
    assert.equal(await p.isEditable('#editor'),access==='editor')
  }
  async function denied(origin,token,data){
    const result=await fetch(drive+'/drive-team',{method:'POST',redirect:'error',
      headers:{origin,'x-guuu-catalog':'2',authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify(data)})
    assert.equal(result.status,403)
    await result.body?.cancel()
  }
  const checkText=(p,expected=text)=>p.waitForFunction(value=>document.querySelector('#editor').value===value,expected)
  try{
    assert.notEqual(card.ticket,other.ticket)
    const outdated=await fetch(drive+'/drive-team',{method:'POST',redirect:'error',
      headers:{origin:drive,authorization:'Bearer '+card.ticket,'content-type':'application/json'},
      body:JSON.stringify({action:'list'})})
    assert.equal(outdated.status,426)
    assert.match(await outdated.text(),/obsolète/)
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
    const firstWrite=alice.waitForRequest(url+'/append')
    await alice.fill('#editor',text)
    await checkText(reader)
    assert(posts>0)
    phase='second espace et conflit de création'
    const authorization=await (await firstWrite).headerValue('authorization')
    assert(authorization)
    const first={space,doc,identity:read(kit('alice')).privateKey}
    await p.fill('#team-space-name',room+' bis')
    await p.check('#team-alice')
    await p.click('#team-create')
    await ready(p,'Prêt · 2')
    space=await p.inputValue('#team-space')
    assert.notEqual(first.space,space)
    const append=p.waitForRequest(r=>r.url()===drive+'/drive-team'&&r.postDataJSON().action==='append')
    await p.fill('#team-doc-name',title+' 5')
    await p.click('#team-append')
    await row(p).waitFor()
    const body=(await append).postDataJSON()
    doc=body.doc
    const issued=readFileSync(kit('alice'))
    assert(read(kit('alice')).privateKey!==first.identity)
    const corrupt=Buffer.from(body.label,'base64')
    corrupt[0]^=1
    const headers={origin:drive,'x-guuu-catalog':'2',authorization:'Bearer '+card.ticket}
    const [same]=await Promise.all([
      p.request.post(drive+'/drive-team',{headers,data:body}),
      denied(drive,card.ticket,{...body,label:corrupt.toString('base64')})
    ])
    assert.equal(same.status(),200)
    assert.deepEqual(await same.json(),{doc,slot:1})
    assert(issued.equals(readFileSync(kit('alice'))))
    phase='même sujet entre organisations'
    const second=await openDoc(p)
    await login(second,'alice','alice',1)
    const write=second.waitForResponse(r=>r.url()===url+'/append' && r.ok())
    await second.fill('#editor',text+' bis')
    const signed=(await write).request().postDataJSON()
    const pull=(await second.waitForRequest(url+'/pull')).postDataJSON()
    for(const [route,data] of [['pull',pull],['append',signed]]){
      assert(data.org==='d_'+space.slice(2) && data.space===space && data.doc===doc)
      const rejected=await alice.request.post(url+'/'+route,{headers:{origin:url,authorization},data})
      assert.equal(rejected.status(),401)
    }
    await checkText(reader)
    const changed={space,doc}
    async function change(epoch,role){
      phase='gestion Bob · '+role
      await p.selectOption('#team-target','bob')
      await p.selectOption('#team-role',role)
      assert(!await p.isChecked('#team-history'))
      const history=epoch===1
      if(history){
        assert(await p.isDisabled('#team-change'))
        await p.check('#team-history')
      }else assert(!await p.isVisible('#team-history'))
      const request=p.waitForRequest(r=>r.url()===drive+'/drive-team'&&r.postDataJSON().action==='change')
      p.once('dialog',dialog=>dialog.accept())
      await p.click('#team-change')
      assert.deepEqual((await request).postDataJSON(),{action:'change',space,epoch,target:'bob',role,history})
      await p.locator('#team-members',{hasText:'Époque '+(epoch+1)}).waitFor()
      const prefix=space+'/epoch-'+(epoch+1)+'/'+doc+'/'
      assert((await row(p).locator('code').textContent()).startsWith(prefix))
      if(role==='remove')assert.equal(await p.locator('#team-target option[value=bob]').count(),0)
      else assert((await p.innerText('#team-members')).includes('bob · '+(history?'Édition':'Lecture seule')))
    }
    const bob=await profile(url+'/team-axum')
    await change(1,'editor')
    await login(bob,'bob','bob',1,2)
    await checkText(bob,text+' bis')
    const amended=text+' avec Bob'
    const published=bob.waitForResponse(r=>r.url()===url+'/append'&&r.ok())
    await bob.fill('#editor',amended)
    const previous=await (await published).request().headerValue('authorization')
    assert(previous)
    const before=(await bob.waitForRequest(url+'/pull')).postDataJSON()
    await change(2,'reader')
    const expired=await bob.request.post(url+'/pull',{headers:{authorization:previous,origin:url},data:before})
    assert.equal(expired.status(),401)
    const downgraded=await profile(url+'/team-axum')
    await login(downgraded,'bob','bob',1,2,'deny')
    await login(downgraded,'bob','bob',1,3,'reader')
    await checkText(downgraded,amended)
    await change(3,'remove')
    assert.deepEqual(readdirSync(join(keys,space,'epoch-4',doc)).sort(),['admin.json','alice.json'])
    const removed=await profile(url+'/team-axum')
    await login(removed,'bob','bob',1,3,'deny')
    await p.fill('#team-doc-name',title+' 6')
    await p.click('#team-append')
    const added=p.locator('#team-docs li').filter({hasText:title+' 6'})
    await added.waitFor()
    doc=(await added.locator('code').textContent()).split('/')[2]
    assert.match(doc,/^[a-f0-9]{64}$/)
    assert.deepEqual(readdirSync(join(keys,space,'epoch-4',doc)).sort(),['admin.json','alice.json'])
    const writer=await profile(url+'/team-axum')
    await login(writer,'alice','alice',2,4)
    assert.equal(await writer.inputValue('#editor'),'')
    await checkText(reader)
    space=first.space
    doc=first.doc
    phase='classement pendant édition'
    await p.selectOption('#team-space',space)
    const renamed=title+' classé',folder='Dossier témoin 831',pending=text+' privé 844'
    secrets.push(folder)
    const stale=await openDrive()
    await stale.setInputFiles('#team-ticket',ticket(1))
    await ready(stale)
    await stale.selectOption('#team-space',space)
    const staleRow=stale.locator('#team-docs li').filter({hasText:fifth})
    await staleRow.locator('.team-folder').fill(folder+' concurrent')
    await row(p).locator('.team-name').fill(renamed)
    await row(p).locator('.team-rename').click()
    fifth=renamed
    await row(p).locator('.team-folder').fill(folder)
    await row(p).locator('.team-move').click()
    await row(p).locator('small',{hasText:folder}).waitFor()
    phase='révision concurrente du catalogue'
    const conflict=stale.waitForResponse(r=>r.url()===drive+'/drive-team' && r.request().postDataJSON().action==='manage')
    await staleRow.locator('.team-move').click()
    assert.equal((await conflict).status(),409)
    await ready(stale,'Conflit de version')
    await stale.click('#team-refresh')
    await row(stale).locator('small',{hasText:folder}).waitFor()
    assert.equal(await row(stale).locator('.team-folder').inputValue(),folder)
    await stale.context().close()
    await checkText(alice)
    phase='publication suspendue pendant la mise en corbeille'
    let release
    const gate=new Promise(resolve=>{release=resolve})
    await alice.route(url+'/append',async route=>{
      await gate
      await route.continue()
    })
    const intercepted=alice.waitForRequest(url+'/append')
    await alice.fill('#editor',pending)
    const late=(await intercepted).postDataJSON()
    assert.equal(late.epoch,1)
    p.once('dialog',dialog=>dialog.accept())
    await row(p).locator('.team-trash').click()
    await row(p).waitFor({state:'detached'})
    const blocked=alice.waitForResponse(url+'/append')
    release()
    assert.equal((await blocked).status(),403)
    const locked=await profile(url+'/team-axum')
    await login(locked,'alice','alice',5,1,'deny')
    await p.check('#team-bin')
    await row(p).locator('.team-restore').waitFor()
    assert.equal(await row(p).locator('a').count(),0)
    phase='restauration et refus de réinjection'
    p.once('dialog',dialog=>dialog.accept())
    await row(p).locator('.team-restore').click()
    await row(p).locator('code',{hasText:space+'/epoch-2/'+doc+'/'}).waitFor()
    const retry=token=>p.request.post(url+'/append',{headers:{origin:url,authorization:token},data:late})
    assert.equal((await retry(authorization)).status(),401)
    await alice.close()
    const recovered=await openDoc(p)
    const authenticated=recovered.waitForRequest(url+'/pull')
    await login(recovered,'alice','alice',5,2)
    await checkText(recovered)
    const current=await (await authenticated).headerValue('authorization')
    assert(current && current!==authorization)
    assert.equal((await retry(current)).status(),409)
    const [copy]=await Promise.all([recovered.waitForEvent('download'),recovered.click('#drive-private-1')])
    assert(readFileSync(await copy.path(),'utf8')===pending)
    await copy.delete()
    await checkText(recovered)
    phase='copie privée après retrait'
    await p.selectOption('#team-target','alice')
    await p.selectOption('#team-role','remove')
    p.once('dialog',dialog=>dialog.accept())
    await p.click('#team-change')
    await p.locator('#team-members',{hasText:'Époque 3'}).waitFor()
    await recovered.locator('#drive-private-1').waitFor({state:'detached'})
    await recovered.locator('#kit:enabled').waitFor()
    await login(recovered,'alice','alice',5,2,'deny')
    assert.equal(await recovered.locator('#drive-private-1').count(),0)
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
    assert.equal(await fresh.locator('#team-space option').count(),2)
    await fresh.selectOption('#team-space',space)
    assert.equal(await fresh.locator('#team-space option:checked').textContent(),room)
    assert.equal(await fresh.locator('#team-docs li').count(),5)
    assert((await row(fresh).locator('code').textContent()).startsWith(space+'/epoch-3/'+doc+'/'))
    const restored=await openDoc(fresh)
    await row(fresh).locator('small',{hasText:folder}).waitFor()
    await login(restored,'reader','reader',5,3)
    await checkText(restored)
    fifth=title+' 5'
    phase='historique après retrait et redémarrage'
    space=changed.space
    doc=changed.doc
    await fresh.selectOption('#team-space',space)
    await fresh.locator('#team-members',{hasText:'Époque 4'}).waitFor()
    assert.equal(await fresh.locator('#team-docs li').count(),2)
    const history=await openDoc(fresh)
    await login(history,'alice','alice',1,4)
    await checkText(history,amended)
    phase='verrouillage du Drive'
    await fresh.dispatchEvent('#lock','click')
    await fresh.locator('#drive-team-panel').waitFor({state:'detached'})
    await fresh.click('#reopen-1')
    await fresh.click('#team-open')
    await fresh.locator('#team-ticket').waitFor()
    assert(!await fresh.isVisible('#team-content'))
    assert.equal(await fresh.locator('#team-docs li').count(),0)
    assert(!fault)
    console.log('Chromium Drive et Axum · deux espaces, sept documents, ajout, rôle, retrait, refus, cloisonnement et reprise vérifiés')
  }catch(error){
    const line=error.stack?.match(/drive-flow\.mjs:(\d+)/)?.[1]
    throw Error('Échec Drive et Axum ('+phase+', ligne '+(line??'?')+')')
  }finally{await browser.close()}
}
