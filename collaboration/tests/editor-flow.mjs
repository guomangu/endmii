// User-visible actions only. Never retain traces, screenshots or request bodies.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'

const {chromium}=createRequire(new URL('../../tests/browser/package.json',import.meta.url))('playwright')
export async function exercise(url,keys,restart){
  const browser=await chromium.launch()
  const marker='Carnet synthétique 94183',prefix='Première ligne 314 · ',suffix=' · dernière ligne 923'
  const offline=' · brouillon isolé 5048'
  const secrets=[marker,prefix,suffix,offline,'PRIVATE KEY']
  const authors=new Set()
  let phase='initialisation',fault=false
  const path=(id,epoch=1,slot=1)=>join(keys,(slot===1?'':'doc-'+slot+'-')+id+'-'+epoch+'.json')
  const read=(...args)=>JSON.parse(readFileSync(path(...args),'utf8'))
  const slots=[1,2,3,4]
  const channels=['keys','commentKeys','presenceKeys']
  const drafts=new Map([[2,'Deuxième carnet 2281'],[3,'Troisième carnet 5928']])
  secrets.push(...drafts.values())
  const logins=new Set(),rings=new Set()
  for(const slot of slots){
    const alice=read('alice',1,slot)
    assert.equal(alice.documentSlot,slot)
    for(const field of channels)rings.add(alice[field][0][1])
    for(const id of ['alice','bob','reader','admin']){
      const kit=read(id,1,slot)
      assert(kit.doc===alice.doc && kit.loginPrivateKey!==kit.privateKey)
      logins.add(kit.loginPrivateKey)
    }
  }
  assert.equal(logins.size,16)
  assert.equal(rings.size,12)
  secrets.push(...logins,...rings)
  for(const id of ['alice','bob','reader','admin']){
    const kit=JSON.parse(readFileSync(path(id),'utf8'))
    assert(!Object.hasOwn(kit,'token'))
    secrets.push(kit.privateKey,...kit.keys.map(([,key])=>key))
  }
  async function profile(clock=false){
    const ctx=await browser.newContext()
    ctx.setDefaultTimeout(15000)
    ctx.on('weberror',()=>{fault=true})
    ctx.on('request',req=>{
      const target=new URL(req.url())
      const body=req.postData()??''
      if(target.hostname!=='127.0.0.1'||target.hash||secrets.some(v=>body.includes(v)||req.url().includes(v)))fault=true
      if(target.origin===url && target.search)fault=true
      if(target.pathname==='/append'){
        const {device,cipher,signature}=req.postDataJSON()
        if(!cipher||!signature)fault=true
        authors.add(device)
      }
    })
    const page=await ctx.newPage()
    if(clock)await page.clock.install()
    await page.goto(url+'/team-axum')
    await page.locator('#kit').waitFor()
    assert(!await page.isVisible('#guest-identity'))
    return page
  }
  async function begin(page,id,epoch,slot=1,file=path(id,epoch,slot)){
    await page.selectOption('#document-slot',String(slot))
    await page.setInputFiles('#kit',file)
    const [popup]=await Promise.all([page.context().waitForEvent('page'),page.click('#oidc-login')])
    await popup.locator('#'+id).waitFor()
    return popup
  }
  async function login(page,id,subject=id,epoch=1,deny=subject!==id,slot=1,file){
    phase='connexion '+id
    const popup=await begin(page,id,epoch,slot,file)
    const finished=page.waitForResponse(r=>r.url()===url+'/login/finish')
    await popup.click('#'+subject)
    const response=await finished
    assert.equal(response.status(),deny?403:200)
    if(deny){
      await page.locator('#kit:enabled').waitFor()
      assert(!await page.isVisible('#workspace'))
      return
    }
    await page.locator('#editor').waitFor()
    const session=await response.json()
    assert.equal(session.epoch,epoch)
    assert.equal(session.documentSlot,slot)
    assert.equal(await page.innerText('#current-document'),'Document '+slot)
    assert.equal(await page.isVisible('#admin'),id==='admin')
    const blank=id!=='reader' && !await page.inputValue('#editor')
    assert.equal(await page.isVisible('#pdf-start'),blank)
    assert.equal(await page.isVisible('#transfer'),blank)
    for(const selector of ['#revoke','#invites'])assert(!await page.isVisible(selector))
  }
  async function lock(page){
    await page.click('#close')
    await locked(page)
  }
  async function locked(page){
    await page.locator('#kit:enabled').waitFor()
    assert(!await page.isVisible('#workspace'))
    assert(!await page.inputValue('#editor'))
    assert(!await page.inputValue('#kit'))
  }
  const text=(page,value)=>page.waitForFunction(expected=>document.querySelector('#editor').value===expected,value)
  try{
    const [a,b]=await Promise.all([profile(),profile(true)])
    phase='annulation'
    const popup=await begin(a,'alice')
    await lock(a)
    if(!popup.isClosed())await popup.waitForEvent('close')
    await login(a,'alice','bob')
    await Promise.all([login(a,'alice'),login(b,'bob')])
    phase='éditions concurrentes'
    await a.fill('#editor',marker)
    await text(b,marker)
    await b.click('#toggle')
    await b.fill('#editor',marker+suffix)
    await b.locator('#pending[data-durable="true"]').waitFor({state:'attached'})
    const saved=a.waitForResponse(r=>r.url()===url+'/append' && r.ok())
    await a.fill('#editor',prefix+marker)
    await saved
    const published=b.waitForResponse(r=>r.url()===url+'/append' && r.ok())
    await b.click('#toggle')
    const firstAppend=(await published).request().postDataJSON()
    const merged=prefix+marker+suffix
    await Promise.all([text(a,merged),text(b,merged)])
    assert(authors.has('alice')&&authors.has('bob'))
    phase='verrouillage avant accusé'
    const gate=Promise.withResolvers()
    await a.context().route(url+'/logout',async route=>{
      await gate.promise
      await route.continue()
    },{times:1})
    const sent=a.waitForRequest(r=>r.url()===url+'/logout' && r.method()==='POST')
    try{
      await lock(a)
      await sent
      assert.match(await a.innerText('#status'),/Déconnexion distante en attente/)
    }finally{gate.resolve()}
    assert.equal((await (await sent).response()).status(),204)
    await a.locator('#status',{hasText:'Déconnexion confirmée.'}).waitFor()
    await login(a,'alice')
    await text(a,merged)
    const extra=await profile()
    await login(extra,'reader')
    await text(extra,merged)
    assert(!await extra.isEditable('#editor'))
    await lock(extra)
    await login(extra,'admin')
    await text(extra,merged)
    phase='fermeture sans réseau'
    await extra.context().setOffline(true)
    await lock(extra)
    await extra.locator('#status',{hasText:'Déconnexion distante non confirmée.'}).waitFor()
    phase='expiration hors ligne après veille'
    await b.click('#toggle')
    await b.context().setOffline(true)
    const draft=merged+offline
    await b.fill('#editor',draft)
    await b.locator('#pending[data-durable="true"]').waitFor({state:'attached'})
    await b.clock.fastForward(301000)
    await locked(b)
    await b.locator('#status',{hasText:'Session expirée. Reconnectez-vous.'}).waitFor()
    await b.locator('#status',{hasText:'Déconnexion distante non confirmée.'}).waitFor()
    await b.clock.setSystemTime(new Date())
    await b.context().setOffline(false)
    await b.reload()
    await login(b,'bob')
    phase='reprise de la file chiffrée'
    await Promise.all([text(a,draft),text(b,draft)])
    phase='retour historique'
    await a.goto('about:blank')
    await a.goBack()
    await locked(a)
    phase='préparation du retrait'
    await extra.context().setOffline(false)
    await Promise.all([login(a,'alice'),login(extra,'admin')])
    await Promise.all([text(a,draft),text(extra,draft)])
    const {org,space,doc}=JSON.parse(readFileSync(path('alice'),'utf8'))
    const session=await a.waitForRequest(url+'/pull')
    const authorization=await session.headerValue('authorization')
    const denied=await a.request.post(url+'/revoke',{headers:{authorization,origin:url},
      data:{org,space,doc,epoch:1,generation:1,target:'bob'}})
    assert.equal(denied.status(),403)
    phase='documents distincts du même appareil'
    const second=await profile()
    await second.selectOption('#document-slot','2')
    await second.setInputFiles('#kit',path('bob'))
    await second.locator('#status',{hasText:'Ce kit ne correspond pas au document choisi.'}).waitFor()
    assert(!await second.isVisible('#oidc-login'))
    const altered={...read('bob'),doc:read('bob',1,2).doc,documentSlot:2}
    await login(second,'bob','bob',1,true,2,{
      name:'doc-2-bob-1.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(altered))
    })
    // Queue two unpublished documents under the same origin, device and epoch.
    for(const [slot,value] of drafts){
      await login(second,'bob','bob',1,false,slot)
      assert.equal(await second.inputValue('#editor'),'')
      await second.click('#toggle')
      await second.fill('#editor',value)
      await second.locator('#pending[data-durable="true"]').waitFor({state:'attached'})
      await lock(second)
    }
    await second.reload()
    for(const slot of [3,2]){
      await login(second,'bob','bob',1,false,slot)
      await text(second,drafts.get(slot))
      await second.locator('#pending[data-durable="false"]').waitFor({state:'attached'})
      if(slot===3)await lock(second)
    }
    await text(b,draft)
    const pull2=await second.waitForRequest(url+'/pull')
    const headers={authorization:await pull2.headerValue('authorization'),origin:url}
    assert.equal((await second.request.post(url+'/pull',{headers,data:pull2.postDataJSON()})).status(),200)
    assert.equal((await second.request.post(url+'/pull',{headers,data:{...pull2.postDataJSON(),doc}})).status(),401)
    assert.equal((await second.request.post(url+'/append',{headers,data:firstAppend})).status(),401)
    phase='brouillon privé avant retrait'
    await b.click('#toggle')
    await b.context().setOffline(true)
    await b.fill('#editor',draft+offline)
    await b.locator('#pending[data-durable="true"]').waitFor({state:'attached'})
    // Inspect only encrypted persistence. No application internals or plaintext leave Chromium.
    const fingerprint=()=>b.evaluate(async()=>{
      const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('guuu-team-outbox-v1')
        req.onsuccess=()=>resolve(req.result)
        req.onerror=()=>reject(req.error)
      })
      try{
        const rows=await new Promise((resolve,reject)=>{
          const req=db.transaction('queues').objectStore('queues').getAll()
          req.onsuccess=()=>resolve(req.result)
          req.onerror=()=>reject(req.error)
        })
        if(rows.length!==1 || !rows[0].preview.byteLength ||
          !rows[0].messages.some(m=>m.device==='bob' && m.cipher && m.signature))return null
        const bytes=new TextEncoder().encode(JSON.stringify([rows[0].messages,Array.from(new Uint8Array(rows[0].preview))]))
        return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))
      }finally{db.close()}
    })
    const before=await fingerprint()
    assert(before)
    phase='retrait administrateur'
    await extra.selectOption('#roster-target','bob')
    extra.once('dialog',d=>d.accept())
    const blocked=a.waitForResponse(r=>r.url()===url+'/pull' && r.status()===401)
    const blocked2=second.waitForResponse(r=>r.url()===url+'/pull' && r.status()===401)
    await extra.click('#roster-revoke')
    await extra.locator('#rotation-help').waitFor()
    await extra.locator('#roster-status',{hasText:'bob révoqué. Écritures bloquées.'}).waitFor()
    await Promise.all([blocked,blocked2])
    await Promise.all([locked(a),locked(second)])
    const refused=b.waitForResponse(r=>r.url().startsWith(url+'/') && r.status()===401)
    await b.context().setOffline(false)
    await b.click('#toggle')
    await refused
    await locked(b)
    await b.reload()
    assert.deepEqual(await fingerprint(),before)
    phase='redémarrage en attente de rotation'
    url=await restart()
    const fresh=await profile()
    await login(fresh,'alice','alice',1,true)
    const stale=await begin(fresh,'alice')
    phase='rotation privée'
    const rotate=()=>execFileSync(process.execPath,['tests/rotate.mjs',keys,'1'],{stdio:'pipe'})
    rotate()
    assert.throws(rotate)
    for(const slot of slots){
      assert(!existsSync(path('bob',2,slot)))
      for(const id of ['alice','reader','admin']){
        const next=read(id,2,slot),old=read(id,1,slot)
        assert(next.doc===old.doc && next.documentSlot===slot && !next.activeDevices.includes('bob'))
        assert(!logins.has(next.loginPrivateKey))
        logins.add(next.loginPrivateKey)
        secrets.push(next.loginPrivateKey)
        for(const field of channels){
          assert(next[field][0][1]===old[field][0][1])
          if(id==='alice')rings.add(next[field][1][1])
        }
      }
    }
    assert.equal(rings.size,24)
    secrets.push(...rings)
    for(const id of ['alice','admin','reader']){
      const kit=JSON.parse(readFileSync(path(id,2),'utf8'))
      const old=JSON.parse(readFileSync(path(id),'utf8'))
      assert(!Object.hasOwn(kit,'token') && !kit.activeDevices.includes('bob'))
      for(const field of ['keys','commentKeys','presenceKeys']){
        assert.deepEqual(kit[field][0],old[field][0])
        assert.notEqual(kit[field][1][1],old[field][0][1])
        secrets.push(kit[field][1][1])
      }
    }
    const late=fresh.waitForResponse(url+'/login/finish')
    await stale.click('#alice')
    assert.equal((await late).status(),403)
    await fresh.locator('#kit:enabled').waitFor()
    const replay=await fresh.request.post(url+'/pull',{headers:{authorization,origin:url},
      data:{...session.postDataJSON(),epoch:2}})
    assert.equal(replay.status(),401)
    await login(fresh,'bob','bob',1,true)
    await login(fresh,'alice','alice',1,true,2)
    const owner=await profile()
    await Promise.all([login(fresh,'alice','alice',2),login(owner,'admin','admin',2)])
    phase='relecture et édition après rotation'
    await Promise.all([text(fresh,draft),text(owner,draft)])
    assert.equal(await owner.locator('#roster-target option[value=bob]').count(),0)
    await fresh.fill('#editor',draft+suffix)
    await text(owner,draft+suffix)
    await lock(fresh)
    for(const [slot,value] of drafts){
      await login(fresh,'alice','alice',2,false,slot)
      await text(fresh,value)
      await lock(fresh)
    }
    await text(owner,draft+suffix)
    assert(!fault)
    console.log('Chromium Axum · quatre documents, files isolées, connexion visible, annulation, refus, concurrence, rôles, déconnexion, expiration, reprise, historique, retrait et rotation après redémarrage vérifiés')
    return url
  }catch(error){
    const line=error.stack?.match(/editor-flow\.mjs:(\d+)/)?.[1]
    throw Error('Échec éditeur Axum ('+phase+', ligne '+(line??'?')+')')
  }finally{await browser.close()}
}
