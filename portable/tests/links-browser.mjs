import {openSettings} from './settings-helper.mjs'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {randomId,createKeys} from '../crypto.js'
import {legacyReader} from './legacy-invitation.mjs'
import {accountId} from '../engine.js'
import assert from 'node:assert/strict'

// Both HTTPS origins are intercepted. No server, DNS or external credentials.
const site='https://guuu.fr',base=site+'/portable/',bucket='https://demo.s3.eu-west-4.idrivee2.com'
const phrase='phrase de test uniquement',filename='sélection.txt',content='Document de démonstration'
const android='https://appassets.androidplatform.net'
const objects=new Map()
let version,expires,oldKeys
let keys={id:randomId(),token:randomId(),readKey:randomId()}
const csp="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' "+bucket+"; img-src 'self' blob: data:; worker-src 'self'; base-uri 'none'; frame-ancestors 'none'"
let onceBox,accessReads=0,box,unexpected=0,reads=0,phase='préparation'
async function intercept(route,guest){
  const req=route.request(),url=new URL(req.url()),method=req.method()
  const reply=(status,body='')=>route.fulfill({status,body,headers:{'access-control-allow-origin':req.headers().origin||site}})
  if([site,android].includes(url.origin) && method==='GET'){
    if(url.pathname==='/portable/' || /^\/portable\/[a-z0-9-]+\.(js|css)$/.test(url.pathname)){
      const file=url.pathname.split('/').pop()||'index.html'
      const body=await readFile(new URL('../'+file,import.meta.url))
      const contentType=file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'
      return route.fulfill({status:200,body,contentType,headers:{'content-security-policy':csp}})
    }
  }
  if(url.origin===site && method==='POST'){
    const data=req.postDataJSON()
    if(!guest && url.pathname==='/portable/links' && data.once===true){
      onceBox=data.box
      return reply(200,JSON.stringify(keys))
    }
    if(guest && url.pathname==='/portable/links/read' && data.id===keys.id && data.readKey===keys.readKey && data.confirm===true){
      if(!onceBox) return reply(404)
      const saved=onceBox
      onceBox=null
      accessReads++
      return reply(200,JSON.stringify({box:saved}))
    }
    if(!guest && url.pathname==='/portable/links' && data.ttl===3600 && data.once===false){
      if(box){
        oldKeys=keys
        keys={id:randomId(),token:randomId(),readKey:randomId()}
      }
      version=1
      expires=Date.now()+data.ttl*1000
      box=data.box
      return reply(200,JSON.stringify(keys))
    }
    if(!guest && url.pathname==='/portable/links/revoke' && oldKeys && data.id===oldKeys.id && data.token===oldKeys.token){
      oldKeys=null
      return reply(200,'{"ok":true}')
    }
    if(!guest && url.pathname==='/portable/links/revoke' && data.id===keys.id && data.token===keys.token){
      box=null
      return reply(200,'{"ok":true}')
    }
    if(!guest && url.pathname==='/portable/links/update' && data.id===keys.id && data.token===keys.token && box){
      if(data.version!==version) return reply(409)
      box=data.box
      return reply(200,JSON.stringify({ok:true,version:++version,expires}))
    }
    if(url.pathname==='/portable/links/read' && data.id===keys.id && data.readKey===keys.readKey)
      return box?reply(200,JSON.stringify({box,version,expires})):reply(404)
  }
  if(url.origin===bucket){
    const key=url.pathname.slice(1),prefix=url.searchParams.get('prefix')
    if(!guest && prefix!==null && method==='GET'){
      const paths=[...objects.keys()].filter(k=>k.startsWith(prefix))
      return reply(200,'<ListBucketResult><Prefix>'+prefix+'</Prefix><IsTruncated>false</IsTruncated>'+
        '<KeyCount>'+paths.length+'</KeyCount>'+paths.map(k=>'<Contents><Key>'+k+'</Key></Contents>').join('')+'</ListBucketResult>')
    }
    if(!guest && method==='PUT'){
      if(objects.has(key)) return reply(412)
      objects.set(key,req.postDataBuffer())
      return reply(200)
    }
    if(method==='GET' && (!guest || (key.includes('/data/') && url.searchParams.has('X-Amz-Signature')
      && !req.headers().authorization && !req.headers().referer))){
      if(guest) reads++
      return objects.has(key)?reply(200,objects.get(key)):reply(404)
    }
  }
  unexpected++
  return route.abort()
}

const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
async function profile(guest){
  const context=await browser.newContext({viewport:{width:guest?320:1440,height:800},serviceWorkers:'block'})
  await context.route('**/*',route=>intercept(route,guest).catch(()=>{unexpected++;return route.abort()}))
  const page=await context.newPage()
  page.on('pageerror',()=>unexpected++)
  page.setDefaultTimeout(10000)
  return page
}
try{
  const owner=await profile(false)
  phase='création'
  await owner.goto(base)
  phase='adresse publique'
  const custom='https://links.example.org'
  await owner.click('#link-origin-access')
  await owner.fill('#link-origin',custom+'/s/../')
  await owner.click('#link-origin-save')
  await owner.locator('#link-origin-status').filter({hasText:/invalide/}).waitFor()
  await owner.fill('#link-origin',custom+'/')
  owner.once('dialog',dialog=>dialog.dismiss())
  await owner.click('#link-origin-save')
  await owner.locator('#link-origin-status').filter({hasText:/annulée/}).waitFor()
  owner.once('dialog',dialog=>dialog.message().includes(custom)?dialog.accept():dialog.dismiss())
  await owner.click('#link-origin-save')
  await owner.locator('#link-origin-status').filter({hasText:/enregistrée/}).waitFor()
  await owner.reload()
  await owner.click('#link-origin-access')
  assert.equal(await owner.inputValue('#link-origin'),custom+'/')
  await owner.click('#link-origin-close')
  phase='création'
  async function connect(owner,mode='login'){
    await owner.selectOption('#mode',mode)
    for(const [id,value] of Object.entries({url:bucket,region:'eu-west-4',username:'demo',
      accessKey:'example',secretKey:'example',password:'compte fictif local'})) await owner.fill('#'+id,value)
    await owner.click('#connect')
  }
  await connect(owner,'create')
  await owner.check('#ack')
  await owner.click('#continue')
  phase='retour au domaine initial'
  await openSettings(owner,'advanced')
  await owner.click('#settings > summary')
  await owner.click('#link-origin-drive')
  assert.equal(await owner.inputValue('#link-origin'),custom+'/')
  owner.once('dialog',dialog=>dialog.accept())
  await owner.click('#link-origin-reset')
  assert.equal(await owner.inputValue('#link-origin'),site+'/s/')
  await owner.click('#link-relay-advanced summary')
  assert.equal(await owner.inputValue('#link-relay'),'')
  await owner.click('#relay-official')
  await owner.click('#link-relay-advanced summary')
  owner.once('dialog',d=>d.accept())
  await owner.click('#link-origin-save')
  await owner.click('#link-origin-close')
  await owner.click('#settings > summary')
  await owner.click('#nav-files')
  phase='import'
  await owner.click('#import-toggle')
  await owner.click('#mkdir')
  await owner.fill('#folder-name','Archives')
  await owner.click('#new-folder .primary')
  async function upload(filename){
    await owner.locator('.entry .open').filter({hasText:'Archives'}).click()
    if(!await owner.isVisible('#upload-files')) await owner.click('#import-toggle')
    const chooser=owner.waitForEvent('filechooser')
    await owner.click('#upload-files')
    await (await chooser).setFiles({name:filename,mimeType:'text/plain',buffer:Buffer.from(content)})
    await owner.locator('.entry').filter({hasText:filename}).waitFor()
  }
  await upload(filename)
  await owner.reload()
  await connect(owner)
  await owner.locator('.entry .open').filter({hasText:'Archives'}).waitFor()
  phase='partage'
  await owner.click('#select-files')
  await owner.check('.select-entry')
  await owner.click('#share-selection')
  await owner.check('#link-relay-mode')
  await owner.selectOption('#link-ttl','3600')
  await owner.fill('#link-phrase',phrase)
  owner.once('dialog',d=>d.message().includes(site)?d.accept():d.dismiss())
  await owner.click('#link-create')
  await owner.locator('#link-url').waitFor()
  await owner.locator('#link-qr').waitFor()
  const link=await owner.inputValue('#link-url')
  assert.ok(link.startsWith(site+'/s/#link=') && !!box && !link.includes(keys.token))
  assert.ok(!await owner.inputValue('#link-phrase'))
  await owner.click('#link-close')
  phase='stockage local'
  await owner.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith('guuu:links:v1:')))
  assert.ok(await owner.evaluate(secrets=>secrets.every(s=>!JSON.stringify(localStorage).includes(s)),
    [link,keys.token,keys.readKey,phrase,'Archives']))
  const guest=await profile(true)
  guest.on('dialog',d=>d.message().includes(site)?d.accept():d.dismiss())
  phase='ouverture invitée'
  await guest.goto(base+new URL(link).hash)
  await guest.locator('#guest-phrase').waitFor()
  assert.ok(guest.url()===base)
  assert.ok(await guest.isHidden('#drive') && await guest.isHidden('#access'))
  await guest.locator('#guest .desktop-open').waitFor()
  assert.ok(await guest.evaluate(()=>document.querySelector('#guest .desktop-open').onclick.toString().includes("'guuu://open'")))
  await guest.fill('#guest-phrase','autre phrase incorrecte')
  await guest.click('#guest-open')
  await guest.locator('#guest-status').filter({hasText:/incorrecte/}).waitFor()
  assert.equal(reads,0)
  assert.ok(!await guest.inputValue('#guest-phrase'))
  phase='lecture invitée'
  await guest.fill('#guest-phrase',phrase)
  await guest.click('#guest-open')
  await guest.locator('#guest-files li').waitFor()
  assert.equal(await guest.locator('#guest-files li').count(),1)
  assert.ok(await guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.equal(await guest.innerText('#guest-play'),'Ouvrir')
  assert.equal(await guest.getByRole('button',{name:'Ouvrir',exact:true}).count(),1)
  await guest.click('#guest-play')
  await guest.locator('dialog.guuu-viewer pre').waitFor()
  assert.ok(await guest.textContent('dialog.guuu-viewer pre')===content)
  assert.equal(reads,1)
  await guest.click('#viewer-close')
  await guest.click('#guest-close')
  await guest.locator('#access').waitFor()
  assert.equal(await guest.locator('#guest-files li').count(),0)
  assert.ok(await guest.evaluate(()=>!localStorage.length && !sessionStorage.length))
  phase='collage'
  await guest.click('#open-link-access')
  await guest.fill('#paste-link-url',link.replace('https://','https://user@'))
  await guest.click('#paste-link-open')
  await guest.locator('#paste-link-status').filter({hasText:/invalide/}).waitFor()
  assert.ok(!await guest.inputValue('#paste-link-url'))
  await guest.fill('#paste-link-url',link)
  await guest.click('#paste-link-open')
  await guest.fill('#guest-phrase',phrase)
  await guest.click('#guest-open')
  await guest.locator('#guest-files li').waitFor()
  await guest.click('#guest-close')
  phase='réception Android'
  const mobile=await profile(false)
  await mobile.addInitScript(()=>{
    window.qrProbes=0
    Object.defineProperty(window,'BarcodeDetector',{get(){window.qrProbes++;throw Error('native provider')}})
  })
  mobile.on('dialog',d=>d.message().includes(site) || d.message().includes('Verrouiller')?d.accept():d.dismiss())
  await mobile.goto(android+'/portable/')
  await mobile.waitForFunction(()=>typeof window.guuuReceiveLink==='function')
  assert.equal(await mobile.evaluate(()=>window.qrProbes),0)
  assert.ok(await mobile.isDisabled('#paste-link-scan'))
  const legacy=site+'/s/#pair='+[randomId(),randomId(),randomId()].join('.')
  assert.ok(await mobile.evaluate(url=>window.guuuReceiveLink(url),legacy))
  await mobile.waitForSelector('#handoff-open')
  await mobile.click('#handoff-close')
  assert.ok(await mobile.evaluate(url=>window.guuuReceiveLink(url),link))
  await mobile.locator('#guest-phrase').waitFor()
  await mobile.click('#guest-close')
  await connect(mobile)
  await mobile.locator('.entry .open').waitFor()
  assert.ok(!await mobile.evaluate(url=>window.guuuReceiveLink(url),link.replace('guuu.fr','foreign.example.org')))
  assert.ok(await mobile.evaluate(url=>window.guuuReceiveLink(url),link))
  await mobile.waitForSelector('#resume-link:enabled')
  assert.ok(await mobile.isVisible('#drive'))
  await mobile.click('#discard-link')
  assert.ok(await mobile.isHidden('#waiting-link'))
  assert.ok(await mobile.isVisible('#drive'))
  assert.ok(await mobile.evaluate(url=>window.guuuReceiveLink(url),legacy))
  await mobile.waitForSelector('#resume-link:enabled')
  await mobile.click('#resume-link')
  await mobile.waitForSelector('#handoff-open')
  assert.ok(await mobile.isHidden('#drive'))
  await mobile.click('#handoff-close')
  await mobile.context().close()
  phase='reconnexion et renouvellement'
  await owner.reload()
  await connect(owner)
  await upload('nouveau.txt')
  if(!await owner.isVisible('#mkdir')) await owner.click('#import-toggle')
  await owner.click('#mkdir')
  await owner.fill('#folder-name','Vide')
  await owner.click('#new-folder .primary')
  await owner.locator('.entry .open').filter({hasText:'Vide'}).waitFor()
  await openSettings(owner,'advanced')
  phase='changement à chaud avant actualisation'
  await owner.click('#settings > summary')
  await owner.click('#link-origin-drive')
  await owner.fill('#link-origin',custom)
  await owner.click('#link-relay-advanced summary')
  await owner.fill('#link-relay','https://relay.example.org')
  await owner.click('#link-relay-advanced summary')
  owner.once('dialog',d=>d.accept())
  await owner.click('#link-origin-save')
  await owner.locator('#link-origin-status').filter({hasText:/enregistrée/}).waitFor()
  await owner.click('#link-origin-close')
  await owner.click('#settings > summary')
  await openSettings(owner,'shares')
  await owner.click('#manage-links')
  await owner.locator('#link-url').waitFor()
  assert.ok(await owner.inputValue('#link-url')===link)
  await owner.evaluate(()=>{
    const now=Date.now
    try{
      Date.now=()=>now()+7200000
      document.querySelector('#link-list').dispatchEvent(new Event('change'))
    }finally{Date.now=now}
  })
  assert.ok(await owner.isDisabled('#link-copy') && !await owner.inputValue('#link-url'))
  assert.match(await owner.innerText('#link-expiry'),/Expiré/)
  await owner.dispatchEvent('#link-list','change')
  phase='actualisation manuelle'
  const snapshot=box
  for(const action of ['cancel','confirm']){
    await owner.click('#link-update')
    await owner.fill('#link-update-phrase',phrase)
    await owner.click('#link-update-verify')
    await owner.locator('#link-update-files').filter({hasText:'nouveau.txt'}).waitFor()
    assert.ok((await owner.innerText('#link-update-files')).includes(filename))
    await owner.locator('#link-update-diff summary').click()
    assert.match(await owner.innerText('#link-update-diff ol'),/Ajout.*nouveau\.txt/)
    await owner.locator('#link-update-diff summary').click()
    assert.ok(!await owner.inputValue('#link-update-phrase'))
    assert.ok(await owner.isDisabled('#link-update-confirm') && box===snapshot && version===1)
    if(action==='confirm') await owner.check('#link-update-consent')
    await owner.click('#link-update-'+action)
    await owner.locator('#link-url').waitFor()
    assert.ok(await owner.inputValue('#link-url')===link)
  }
  await owner.locator('#link-status').filter({hasText:/Partage actualisé/}).waitFor()
  assert.ok(version===2 && box!==snapshot)
  await guest.goto('about:blank')
  await guest.goto(base+new URL(link).hash)
  await guest.fill('#guest-phrase',phrase)
  await guest.click('#guest-open')
  const folder=name=>guest.locator('#guest-files button.guest-folder').filter({hasText:name})
  const rows=guest.locator('#guest-files li')
  await folder('Archives').click()
  await rows.filter({hasText:'nouveau.txt'}).waitFor()
  assert.equal(await rows.count(),3)
  phase='dossier vide mobile'
  await folder('Vide').click()
  assert.match(await guest.innerText('#guest-count'),/dossier est vide/)
  assert.ok(await guest.isDisabled('#guest-all'))
  assert.ok(await guest.isHidden('#guest-play'))
  assert.equal(await guest.locator('#guest-crumbs button').count(),3)
  await guest.click('#guest-up')
  assert.equal(await rows.count(),3)
  assert.ok(await guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await guest.click('#guest-close')
  assert.equal(await rows.count(),0)
  phase='renouvellement'
  await owner.click('#link-renew')
  assert.ok((await owner.innerText('#link-summary')).includes(site+'/s/'))
  let warned=false
  owner.once('dialog',dialog=>{
    warned=dialog.message().includes('sans phrase')
    return dialog.dismiss()
  })
  await owner.click('#link-create')
  assert.ok(warned && version===2 && !oldKeys)
  await owner.check('#link-replace')
  await owner.selectOption('#link-ttl','3600')
  await owner.fill('#link-phrase',phrase)
  owner.once('dialog',d=>d.message().includes(site)?d.accept():d.dismiss())
  await owner.click('#link-create')
  await owner.locator('#link-status').filter({hasText:/Ancien lien révoqué/}).waitFor()
  const renewed=await owner.inputValue('#link-url')
  assert.ok(renewed!==link && !oldKeys)
  for(const url of [link,renewed]){
    assert.ok(url.startsWith(site+'/s/#link=') &&
      url.endsWith('.v2.'+Buffer.from('guuu.fr').toString('base64url')))
  }
  await guest.goto('about:blank')
  await guest.setViewportSize({width:390,height:844})
  await guest.clock.install()
  await guest.goto(base+new URL(renewed).hash)
  await guest.fill('#guest-phrase',phrase)
  await guest.click('#guest-open')
  phase='navigation et recherche'
  await folder('Archives').click()
  await rows.filter({hasText:'nouveau.txt'}).waitFor()
  assert.equal(await rows.count(),3)
  await guest.selectOption('#guest-filter','Documents')
  assert.equal(await rows.count(),2)
  await guest.click('#guest-all')
  assert.equal(await guest.locator('#guest-files input:checked').count(),2)
  await guest.selectOption('#guest-sort','name-desc')
  assert.match(await rows.first().innerText(),/sélection.txt/)
  assert.equal(await guest.locator('#guest-files input:checked').count(),2)
  await guest.fill('#guest-search','selection')
  assert.equal(await rows.count(),1)
  assert.ok(await guest.isHidden('#guest-zip') || await guest.isDisabled('#guest-zip'))
  await guest.locator('#guest-files input').check()
  assert.equal(await guest.innerText('#guest-play'),'Lire la sélection')
  await guest.click('#guest-play')
  await guest.locator('dialog.guuu-viewer pre').waitFor()
  assert.equal(await guest.textContent('dialog.guuu-viewer pre'),content)
  await guest.click('#viewer-close')
  await guest.click('#guest-clear')
  assert.ok(await guest.isHidden('#guest-zip') || await guest.isDisabled('#guest-zip'))
  assert.ok(await guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  phase='rubriques et archive bureau'
  await guest.setViewportSize({width:1440,height:900})
  const section=name=>guest.locator('#guest-sections button').filter({hasText:name})
  await section('Vidéos').click()
  assert.equal(await rows.count(),0)
  await section('Documents').click()
  assert.equal(await rows.count(),2)
  await section('Dossiers').click()
  await guest.click('#guest-all')
  assert.match(await guest.innerText('#guest-count'),/2 fichiers/)
  const zip=guest.waitForEvent('download')
  await guest.click('#guest-zip')
  const archive=await zip
  assert.equal(archive.suggestedFilename(),'GUUU-partage.zip')
  execFileSync('python3',['-c',`import sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    assert z.testzip() is None
    assert sorted(z.namelist())==['Archives/','Archives/Vide/','Archives/nouveau.txt','Archives/sélection.txt']
    for name in z.namelist():
        if not name.endswith('/'): assert z.read(name)==sys.argv[2].encode()
`,await archive.path(),content])
  assert.equal(reads,4)
  phase='expiration en cours de consultation'
  await guest.clock.fastForward(3700000)
  await guest.locator('#guest-status').filter({hasText:/expiré/}).waitFor()
  assert.ok(await guest.isHidden('#guest-library'))
  assert.equal(await rows.count(),0)
  await guest.click('#guest-close')
  await guest.setViewportSize({width:320,height:800})
  phase='révocation'
  await guest.clock.setSystemTime(new Date())
  owner.once('dialog',dialog=>dialog.accept())
  await owner.click('#link-revoke')
  await owner.locator('#link-status').filter({hasText:/révoqué/}).waitFor()
  assert.ok(!box)
  await guest.goto('about:blank')
  await guest.goto(base+new URL(renewed).hash)
  await guest.fill('#guest-phrase',phrase)
  await guest.click('#guest-open')
  await guest.locator('#guest-status').filter({hasText:/indisponible/}).waitFor()
  assert.equal(await guest.locator('#guest-files li').count(),0)
  assert.equal(reads,4)
  for(const kind of ['kit','invitation']){
    phase='transmission '+kind
    const coords={url:bucket,region:'eu-west-4',username:'demo'}
    let fixture
    if(kind==='invitation'){
      const password=randomId()
      const {envelope}=await createKeys(password,'guuu-portable-v1/'+await accountId(coords)+'/')
      const invitation=await legacyReader(coords,envelope,password,phrase)
      fixture=Array.from(new Uint8Array(await invitation.arrayBuffer()))
    }
    const fragment=await owner.evaluate(async({kind,coords,phrase,fixture})=>{
      const {createAccessLink}=await import('./links.js')
      const {encodeKit}=await import('./account-codec.js')
      const {randomId}=await import('./crypto.js')
      const blob=kind==='kit'?await encodeKit({...coords,accessKey:randomId(),secretKey:randomId()},phrase):
        new Blob([new Uint8Array(fixture)],{type:'application/octet-stream'})
      // Deliberately advertise a different role than the encrypted invitation.
      // Legacy official links predate the two-address preference set above.
      const link=await createAccessLink(blob,{...coords,origin:location.origin,kind,role:kind==='kit'?'kit':'contributor',ttl:3600})
      const url=new URL(link.url)
      if(url.origin!==location.origin || url.pathname!=='/s/' || url.hash.includes('.v2.')) throw Error('Format historique attendu')
      return url.hash
    },{kind,coords,phrase,fixture})
    const before=accessReads,id=kind==='kit'?'#quick':'#join'
    await guest.goto('about:blank')
    await guest.goto(base+fragment)
    await guest.locator('#handoff-open').waitFor()
    assert.ok(guest.url()===base && !!onceBox && accessReads===before)
    await guest.click('#handoff-open')
    await guest.locator(id+'-verified').waitFor()
    assert.ok(!onceBox && accessReads===before+1)
    const source=await guest.innerText(id+'-source')
    assert.ok(source.includes(bucket) && source.includes(kind==='kit'?'Kit personnel':'Lecture et dépôt'))
    assert.ok(!await guest.isEditable(id+'-url'))
    assert.ok(await guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await guest.fill(id+'-phrase',phrase)
    if(kind==='kit') await guest.fill('#quick-pass',randomId())
    else{
      await guest.fill('#join-accessKey',randomId())
      await guest.fill('#join-secretKey',randomId())
      await guest.check('#join-consent')
    }
    await guest.click(id+'-submit')
    await guest.locator(id+'-result').filter({hasText:/Confirmez cette origine/}).waitFor()
    if(kind==='invitation'){
      const cleared=async()=>{
        for(const name of ['phrase','accessKey','secretKey'])
          assert.ok(await guest.locator('#join-'+name).evaluate(el=>el.value===''))
        assert.equal(await guest.isChecked('#join-consent'),false)
      }
      await cleared()
      await guest.fill('#join-phrase',phrase)
      await guest.fill('#join-accessKey',randomId())
      await guest.fill('#join-secretKey',randomId())
      await guest.check('#join-verified')
      await guest.check('#join-consent')
      await guest.click('#join-submit')
      await guest.locator('#join-result').filter({hasText:/ne correspondent pas/}).waitFor()
      await cleared()
    }
    assert.equal(reads,4)
  }
  assert.equal(unexpected,0)
  console.log('Partage simulé bureau et invité mobile isolé, lecture, collage, Android simulé, actualisation, renouvellement, révocation, kit et invitation OK')
}catch{
  // Browser errors can contain the address of the private invitation.
  throw new Error('Échec du partage simulé pendant la phase '+phase)
}finally{await browser.close()}
