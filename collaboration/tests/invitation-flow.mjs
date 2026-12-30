// Run after editor-flow: Bob was removed and the private station issued epoch 2.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'

const {chromium}=createRequire(new URL('../../tests/browser/package.json',import.meta.url))('playwright')
export async function invitationFlow(url,keys){
  const file=(id,epoch,slot=1)=>join(keys,(slot===1?'':'doc-'+slot+'-')+id+'-'+epoch+'.json')
  const read=f=>JSON.parse(readFileSync(f,'utf8'))
  const identity=join(keys,'guest-identity.json')
  const note='Carnet synthétique 94183',comment='Commentaire privé 8913'
  const secrets=[note,comment,'PRIVATE KEY',read(identity).privateKey]
  const references=new Set()
  const sql=query=>execFileSync('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8'}).trim()
  const rotate=epoch=>execFileSync(process.execPath,['tests/rotate.mjs',keys,String(epoch)],{stdio:'pipe'})
  const slots=[1,2,3,4]
  let phase='identité',fault=false
  const browser=await chromium.launch()
  async function page(){
    const ctx=await browser.newContext()
    ctx.setDefaultTimeout(15000)
    ctx.on('weberror',()=>{fault=true})
    ctx.on('request',req=>{
      const target=new URL(req.url())
      if(target.hostname!=='127.0.0.1'||target.hash||(target.origin===url && target.search)||
        [...references].some(ref=>req.url().includes(ref))||
        secrets.some(v=>req.url().includes(v)||(req.postData()??'').includes(v)))fault=true
    })
    const p=await ctx.newPage()
    await p.goto(url+'/team-axum')
    return p
  }
  async function confirm(p,id,route){
    const [popup]=await Promise.all([p.context().waitForEvent('page'),p.click('#oidc-login')])
    const response=p.waitForResponse(url+'/login/'+route)
    await popup.click('#'+id)
    return response
  }
  async function login(id,epoch,denied=false){
    const p=await page()
    const kit=read(file(id,epoch))
    secrets.push(kit.loginPrivateKey,kit.privateKey,...kit.keys.map(([,k])=>k))
    await p.setInputFiles('#kit',file(id,epoch))
    const response=await confirm(p,id,'finish')
    assert.equal(response.status(),denied?403:200)
    if(denied){
      await p.locator('#kit:enabled').waitFor()
      assert(!await p.isVisible('#workspace'))
    }else{
      await p.waitForFunction(marker=>document.querySelector('#editor').value.includes(marker),note)
      assert.equal((await response.json()).role,kit.role)
    }
    return p
  }
  async function invite(admin){
    await admin.fill('#ax-reference','')
    await admin.click('#ax-invite')
    await admin.locator('#ax-invite-status',{hasText:'Invitation créée'}).waitFor()
    await admin.waitForFunction(()=>document.querySelector('#ax-reference').value.length===64)
    const ref=await admin.inputValue('#ax-reference')
    assert(/^[0-9a-f]{64}$/.test(ref)&&!references.has(ref))
    references.add(ref)
    return ref
  }
  async function accept(ref,id='guest',input=identity){
    const p=await page()
    await p.setInputFiles('#ax-identity',input)
    await p.fill('#ax-invitation',ref)
    await p.click('#ax-accept')
    const response=await confirm(p,id,'accept')
    await p.locator('#ax-accept-status',{hasText:response.ok()?'Invitation acceptée':'Acceptation non confirmée'}).waitFor()
    if(response.ok())assert.deepEqual(await response.json(),{epoch:2})
    assert(!await p.isVisible('#workspace')&&!await p.inputValue('#editor')&&!await p.inputValue('#ax-identity'))
    await p.context().close()
    return response.status()
  }
  try{
    assert.equal(Object.keys(read(identity)).sort().join(','),'device,org,privateKey,space')
    const admin=await login('admin',2)
    const {org,space,doc}=read(file('admin',2))
    async function forbidden(p,role,epoch=2){
      const authorization=await (await p.waitForRequest(url+'/pull')).headerValue('authorization')
      const res=await p.request.post(url+'/invite',{headers:{authorization,origin:url},
        data:{org,space,doc,generation:1,epoch,target:'guest',role}})
      assert.equal(res.status(),403)
    }
    phase='plafond'
    await forbidden(admin,'admin')
    const alice=await login('alice',2)
    assert(!await alice.isVisible('#ax-invite'))
    await forbidden(alice,'commenter')
    phase='annulation'
    const cancelled=await invite(admin)
    await admin.click('#ax-cancel')
    await admin.locator('#ax-invite-status',{hasText:'Invitation annulée'}).waitFor()
    assert.equal(await accept(cancelled),403)
    phase='expiration'
    const expired=await invite(admin)
    assert.equal(sql("UPDATE public.invitations SET expires_at=clock_timestamp()-interval '1 second' WHERE org='atelier' AND space='essai' RETURNING device"),'guest')
    assert.equal(await accept(expired),403)
    phase='sujet et appareil'
    const ref=await invite(admin)
    assert.equal(await accept(ref,'alice'),403)
    const wrong={...read(identity),privateKey:read(file('alice',2)).privateKey}
    assert.equal(await accept(ref,'guest',{name:'guest-identity.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(wrong))}),403)
    assert.equal(sql("SELECT count(*) FROM public.members WHERE org='atelier' AND space='essai' AND device='guest'"),'0')
    assert.throws(()=>rotate(2))
    for(const slot of slots)assert(!existsSync(file('guest',2,slot))&&!existsSync(file('guest',3,slot)))
    phase='concurrence et rejeu'
    assert.deepEqual((await Promise.all([accept(ref),accept(ref)])).sort(),[200,403])
    assert.equal(await accept(ref),403)
    await alice.locator('#kit:enabled').waitFor()
    assert(!await alice.isVisible('#workspace'))
    for(const slot of slots)assert(!existsSync(file('guest',3,slot)))
    phase='remise privée'
    rotate(2)
    for(const slot of slots){
      const guest=read(file('guest',3,slot)),old=read(file('admin',2,slot))
      assert(guest.role==='commenter'&&guest.doc===old.doc&&!guest.activeDevices.includes('bob'))
      for(const field of ['keys','commentKeys','presenceKeys']){
        assert.equal(guest[field].length,3)
        assert(guest[field].slice(0,2).every(([,key],i)=>key===old[field][i][1]))
        secrets.push(...guest[field].map(([,key])=>key))
      }
    }
    phase='discussion'
    const owner=await login('admin',3),guest=await login('guest',3)
    assert(!await guest.isEditable('#editor')&&!await guest.isVisible('#ax-invite'))
    await guest.locator('#editor').evaluate(e=>{e.focus();e.setSelectionRange(0,4);e.dispatchEvent(new Event('select'))})
    await guest.fill('#comment-text',comment)
    await guest.click('#comment-add')
    const thread=p=>p.locator('#comment-list article',{hasText:comment})
    await thread(owner).waitFor()
    assert.match(await thread(owner).textContent(),/guest/)
    phase='retrait'
    await owner.selectOption('#roster-target','guest')
    owner.once('dialog',dialog=>dialog.accept())
    await owner.click('#roster-revoke')
    await owner.locator('#rotation-help').waitFor()
    await guest.locator('#kit:enabled').waitFor()
    assert(!await guest.isVisible('#workspace'))
    rotate(3)
    for(const slot of slots)for(const id of ['guest','bob'])assert(!existsSync(file(id,4,slot)))
    await login('guest',3,true)
    const next=await login('admin',4)
    await thread(next).waitFor()
    await forbidden(next,'commenter',4)
    assert(!fault)
    console.log('Chromium Axum · invitation nominative, plafond, annulation, expiration, double acceptation, quatre kits, commentaire, retrait et historique vérifiés')
  }catch(error){
    const line=error.stack?.match(/invitation-flow\.mjs:(\d+)/)?.[1]
    throw Error('Échec invitations Axum ('+phase+', ligne '+(line??'?')+')')
  }finally{await browser.close()}
}
