import {openSettings} from './settings-helper.mjs'
import assert from 'node:assert/strict'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'

const base='http://127.0.0.1:1420/portable/'
const origin='https://demo.s3.eu-west-4.idrivee2.com'
const secrets={accessKey:'example-access',secretKey:'example-secret',password:' mot de passe test '}
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
try{
  const page=await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true,serviceWorkers:'block'})
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(base) && route.request().method()==='GET') return route.continue()
    errors.push('Requête externe')
    return route.abort()
  })
  await page.goto(base)
  assert.equal(await page.locator('#skip-index,#index-consent,#index-build').count(),0)
  const field=id=>page.locator('#'+id)
  const submit=()=>field('connect').click()
  const fill=async values=>{
    for(const [id,value] of Object.entries(values)) await field(id).fill(value)
  }
  async function noSecrets(){
    const stored=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))
    for(const value of Object.values(secrets)) assert.ok(!stored.includes(value.trim()))
  }
  const empty=async ids=>{
    for(const id of ids) assert.equal(await field(id).inputValue(),'')
  }
  await field('start-create').click()
  assert.equal(await field('mode').inputValue(),'create')
  await field('start-login').click()
  assert.equal(await field('mode').inputValue(),'login')
  await field('start-received').click()
  assert.ok(await field('quick-file').isVisible())
  assert.ok(await field('join-file').isVisible())
  await field('url').fill('demo.s3.eu-west-1.amazonaws.com.invalid')
  assert.ok(!(await field('bucket-origin').textContent()).includes('Amazon S3'))
  await field('url').fill('demo.s3.eu-west-1.amazonaws.com')
  assert.ok((await field('bucket-origin').textContent()).includes('Amazon S3'))
  assert.equal(await field('username').getAttribute('autocomplete'),'username')
  for(const [mode,hint] of [['create','new-password'],['recover','off'],['login','current-password']]){
    await field('mode').selectOption(mode)
    assert.equal(await field('password').getAttribute('autocomplete'),hint)
  }
  for(const id of ['url','bucket','username','region',...Object.keys(secrets)]){
    assert.ok(await field(id).evaluate(el=>!el.spellcheck && el.getAttribute('autocorrect')==='off'
      && ['none','off'].includes(el.getAttribute('autocapitalize'))))
  }
  await fill({url:'  s3.eu-west-4.idrivee2.com/  '})
  assert.ok(await field('bucket').isVisible())
  assert.ok(await field('bucket').evaluate(el=>el.required && !el.checkValidity()))
  await fill({bucket:' demo ',username:' demo ',...secrets})
  assert.ok((await field('bucket-origin').textContent()).includes(origin))
  assert.ok((await field('region').getAttribute('placeholder')).includes('eu-west-4'))
  await field('toggle-password').click()
  assert.equal(await field('password').getAttribute('type'),'text')
  await noSecrets()
  await page.reload()
  await empty(Object.keys(secrets))
  assert.equal(await field('url').inputValue(),origin)
  assert.equal(await field('username').inputValue(),'demo')
  await fill(secrets)
  await field('clear-access').click()
  await empty(['url','username',...Object.keys(secrets)])
  await page.evaluate(()=>sessionStorage.setItem('guuu.login.draft.v1','{invalid'))
  await page.reload()
  await empty(['url','username'])
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('guuu.login.draft.v1')),null)
  await page.evaluate(async({origin,password})=>{
    const {createKeys,randomId,seal}=await import('./crypto.js')
    const {accountId}=await import('./engine.js')
    const prefix='guuu-portable-v1/'+await accountId({url:origin,username:'demo'})+'/'
    const {key,envelope}=await createKeys(password,prefix)
    const objects=new Map([[prefix+'account.key',envelope]])
    for(let i=1;i<=1001;i++){
      const id=randomId(),path=prefix+'journal/'+id
      const event={id,v:1,clock:i,op:'preference',key:'theme',value:'light'}
      objects.set(path,await seal(key,new TextEncoder().encode(JSON.stringify(event)),path))
    }
    const stats=window.stats={reads:0,peak:0,inflight:0,progress:[],invalid:0}
    const status=document.querySelector('#status')
    new MutationObserver(()=>stats.progress.push(status.textContent)).observe(status,{childList:true})
    window.fetch=async(path,{method,signal})=>{
      const url=new URL(path)
      if(method!=='GET'||url.origin!==origin){
        stats.invalid++
        return new Response('',{status:403})
      }
      const filter=url.searchParams.get('prefix')
      if(filter){
        const offset=url.searchParams.has('continuation-token')?1000:0
        const rows=[...objects.keys()].filter(k=>k.startsWith(filter)).slice(offset)
        const more=rows.length>1000
        return new Response('<ListBucketResult><Prefix>'+filter+'</Prefix><IsTruncated>'+more+
          '</IsTruncated><KeyCount>'+Math.min(1000,rows.length)+'</KeyCount>'+
          rows.slice(0,1000).map(k=>'<Contents><Key>'+k+'</Key></Contents>').join('')+
          (more?'<NextContinuationToken>suite</NextContinuationToken>':'')+'</ListBucketResult>')
      }
      const object=url.pathname.slice(1)
      if(object.includes('/journal/')){
        if(window.hold) return new Promise((_,reject)=>{
          signal.throwIfAborted()
          signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
        })
        stats.reads++
        stats.peak=Math.max(stats.peak,++stats.inflight)
        await new Promise(resolve=>setTimeout(resolve,5))
        stats.inflight--
      }
      return new Response(objects.get(object),{status:objects.has(object)?200:404})
    }
  },{origin,password:secrets.password})
  await fill({url:' s3.eu-west-4.idrivee2.com ',bucket:' demo ',region:' eu-west-4 ',username:' demo ',
    accessKey:' '+secrets.accessKey+' ',secretKey:' '+secrets.secretKey+' ',password:secrets.password.trim()})
  await field('toggle-password').click()
  await submit()
  await field('error').filter({hasText:/Mot de passe incorrect/}).waitFor()
  assert.equal(await field('password').getAttribute('type'),'password')
  assert.equal(await field('password').inputValue(),'')
  await empty(['accessKey','secretKey'])
  await fill(secrets)
  await page.evaluate(()=>{window.hold=true})
  await submit()
  await field('status').filter({hasText:/0 \/ 1001/}).waitFor()
  await field('cancel-login').click()
  await field('error').filter({hasText:/annulée/}).waitFor()
  assert.equal(await field('password').inputValue(),'')
  await noSecrets()
  await fill(secrets)
  await page.evaluate(()=>{
    window.hold=false
    stats.progress=[]
    document.addEventListener('portable-active',event=>window.testSession=event.detail,{once:true})
  })
  await submit()
  await field('drive').waitFor()
  const stats=await page.evaluate(()=>window.stats)
  assert.equal(stats.invalid,0)
  assert.equal(stats.reads,1001)
  assert.ok(stats.peak>1 && stats.peak<=8)
  assert.ok(stats.progress.includes('Inventaire du journal · 1001 événements'))
  assert.ok(stats.progress.some(s=>/Lecture du journal chiffré · 20 \/ 1001/.test(s)))
  assert.ok(stats.progress.includes('Lecture du journal chiffré · 1001 / 1001'))
  await empty(['url','username',...Object.keys(secrets)])
  await noSecrets()
  await openSettings(page,'advanced')
  const categories=page.locator('#account-tools .account-category > summary')
  const expectedCategories=[
    'Mon compte','Mes appareils','Partages','Sauvegarde et restauration','Stockage',
    'Lecture multimédia','Apparence','Sécurité','Performances','Paramètres avancés','À propos'
  ]
  assert.deepEqual((await categories.allTextContents()).sort(),expectedCategories.sort())
  await page.click('#audit-controls > summary')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.ok(await field('audit-repair').isDisabled())
  await field('audit-consent').check()
  await field('audit-repair').click()
  await field('audit-result').filter({hasText:/Liste vérifiée et actualisée/}).waitFor()
  // Simulate the engine's withdrawal signal separately from transport tests.
  await page.evaluate(()=>{
    Object.defineProperty(window.testSession,'revoked',{value:true})
    window.testSession.lock()
  })
  assert.ok(await field('drive').isHidden())
  assert.match(await field('error').textContent(),/copies déjà téléchargées/)
  await page.reload()
  await empty(['url','username',...Object.keys(secrets)])
  assert.deepEqual(errors,[])
  console.log('Connexion mobile, annulation et correction OK',stats.reads,'événements, pic',stats.peak)
}finally{await browser.close()}
