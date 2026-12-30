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
  const path=(id,epoch=1)=>join(keys,id+'-'+epoch+'.json')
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
  async function begin(page,id,epoch){
    await page.setInputFiles('#kit',path(id,epoch))
    const [popup]=await Promise.all([page.context().waitForEvent('page'),page.click('#oidc-login')])
    await popup.locator('#'+id).waitFor()
    return popup
  }
  async function login(page,id,subject=id,epoch=1,deny=subject!==id){
    phase='connexion '+id
    const popup=await begin(page,id,epoch)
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
    assert.equal((await response.json()).epoch,epoch)
    assert.equal(await page.isVisible('#admin'),id==='admin')
    assert.equal(await page.isVisible('#pdf-start'),id!=='reader' && !await page.inputValue('#editor'))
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
    await b.click('#toggle')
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
    await extra.click('#roster-revoke')
    await extra.locator('#rotation-help').waitFor()
    await extra.locator('#roster-status',{hasText:'bob révoqué. Écritures bloquées.'}).waitFor()
    await blocked
    await locked(a)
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
    assert(!existsSync(path('bob',2)))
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
    const owner=await profile()
    await Promise.all([login(fresh,'alice','alice',2),login(owner,'admin','admin',2)])
    phase='relecture et édition après rotation'
    await Promise.all([text(fresh,draft),text(owner,draft)])
    assert.equal(await owner.locator('#roster-target option[value=bob]').count(),0)
    await fresh.fill('#editor',draft+suffix)
    await text(owner,draft+suffix)
    assert(!fault)
    console.log('Chromium Axum · connexion visible, annulation, refus, concurrence, rôles, déconnexion, expiration, reprise, historique, retrait et rotation après redémarrage vérifiés')
  }catch(error){
    const line=error.stack?.match(/editor-flow\.mjs:(\d+)/)?.[1]
    throw Error('Échec éditeur Axum ('+phase+', ligne '+(line??'?')+')')
  }finally{await browser.close()}
}
