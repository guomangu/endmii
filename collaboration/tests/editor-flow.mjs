// User-visible actions only. Never retain traces, screenshots or request bodies.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

const {chromium}=createRequire(new URL('../../tests/browser/package.json',import.meta.url))('playwright')
export async function exercise(url,keys){
  const browser=await chromium.launch()
  const marker='Carnet synthétique 94183',prefix='Première ligne 314 · ',suffix=' · dernière ligne 923'
  const offline=' · brouillon isolé 5048'
  const secrets=[marker,prefix,suffix,offline,'PRIVATE KEY']
  const authors=new Set()
  let phase='initialisation',fault=false
  const path=id=>join(keys,id+'-1.json')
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
  async function begin(page,id){
    await page.setInputFiles('#kit',path(id))
    const [popup]=await Promise.all([page.context().waitForEvent('page'),page.click('#oidc-login')])
    await popup.locator('#'+id).waitFor()
    return popup
  }
  async function login(page,id,subject=id){
    phase='connexion '+id
    const popup=await begin(page,id)
    const finished=page.waitForResponse(r=>r.url()===url+'/login/finish')
    await popup.click('#'+subject)
    const response=await finished
    assert.equal(response.status(),subject===id?200:403)
    if(subject!==id){
      await page.locator('#kit:enabled').waitFor()
      assert(!await page.isVisible('#workspace'))
      return
    }
    await page.locator('#editor').waitFor()
    for(const selector of ['#admin','#revoke','#invites','#pdf-start'])assert(!await page.isVisible(selector))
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
    assert(!fault)
    console.log('Chromium Axum · connexion visible, annulation, refus, concurrence, rôles, déconnexion, expiration, reprise et historique vérifiés')
  }catch(error){
    const line=error.stack?.match(/editor-flow\.mjs:(\d+)/)?.[1]
    throw Error('Échec éditeur Axum ('+phase+', ligne '+(line??'?')+')')
  }finally{await browser.close()}
}
