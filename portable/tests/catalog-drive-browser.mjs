import {launchFixture} from './launch-fixture.mjs'
import {manualWeb} from './validated-consent.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {mkdir} from 'node:fs/promises'

const app='https://drive.example.org/portable/'
const root=process.env.CATALOG_WEB_DIR || fileURLToPath(new URL('../',import.meta.url))
const browser=await launchFixture()
await mkdir('target/qa-rc30',{recursive:true})
try{
  const page=await browser.newPage({viewport:{width:1366,height:900},serviceWorkers:'block'})
  const errors=[]
  page.setDefaultTimeout(60000)
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>{
    const url=route.request().url(),file=url.slice(app.length)||'index.html'
    if(url.endsWith('.png') || url.endsWith('.webmanifest')) return route.abort()
    if(url.startsWith(app)&&/^[a-zA-Z0-9_-]+\.(js|html|css|png|webmanifest)$/.test(file))
      return route.fulfill({path:root+'/'+file})
    errors.push(new URL(url).origin)
    return route.abort()
  })
  await page.goto(app)
  await page.waitForSelector('#connect')
  await page.check('#remember-direct')
  const s3=await page.evaluate(async()=>{
    const prefixURL=document.querySelector('script[src$="app.js"]').src.slice(0,-'app.js'.length)
    const {accountId}=await import(prefixURL+'engine.js')
    const {createKeys,randomId,seal}=await import(prefixURL+'crypto.js')
    window.calls=[]
    window.denied=[]
    const origin='https://demo.s3.eu-west-4.example.invalid'
    const config={url:origin,region:'eu-west-4',username:'demo-'+randomId(),accessKey:'example',secretKey:'example'}
    const password=randomId(),prefix='guuu-portable-v1/'+await accountId(config)+'/'
    const {key,envelope}=await createKeys(password,prefix)
    const objects=new Map([[prefix+'account.key',envelope]])
    const encoder=new TextEncoder()
    const native=window.fetch
    window.fetch=async (input,params={})=>{
      const url=new URL(input.url||input,location.href)
      if(url.origin===location.origin) return native(input,params)
      if(url.origin==='https://api.tvmaze.com'){
        window.calls.push(url.href)
        if(window.calls.length===1) await new Promise(resolve=>window.release=resolve)
        const show={id:123,name:'Aube',premiered:'2011-02-01',genres:['Science','Drama'],summary:'Fiche de test Aube'}
        return Response.json(url.pathname.startsWith('/search')?[{show}]:show)
      }
      if(url.origin!==origin||params.method!=='GET'||url.pathname.includes('/data/')) {window.denied.push(url.origin);throw Error('Sortie interdite')}
      const stem=url.searchParams.get('prefix')
      if(stem!==null){
        const keys=[...objects.keys()].filter(k=>k.startsWith(stem)).sort()
        const offset=Number(url.searchParams.get('continuation-token')||0)
        const page=keys.slice(offset,offset+1000),more=keys.length>offset+1000
        return new Response('<ListBucketResult><Prefix>'+stem+'</Prefix><IsTruncated>'+more+'</IsTruncated>'+(more?'<NextContinuationToken>'+(offset+1000)+'</NextContinuationToken>':'')+'<KeyCount>'+page.length+'</KeyCount>'+page.map(k=>'<Contents><Key>'+k+'</Key><Size>'+objects.get(k).length+'</Size></Contents>').join('')+'</ListBucketResult>')
      }
      const bytes=objects.get(url.pathname.slice(1))
      return bytes?new Response(bytes):new Response('',{status:404})
    }
    const folderId=randomId()
    async function add(i){
      const id=i===17?folderId:randomId(),path=prefix+'journal/'+id
      const name=i<16?'Aube (2011) - '+String(i+1).padStart(2,'0')+' VF VOSTFR [1080p].mkv':i===17?'[Refrain] Aube (2011) (01-16) VF VOSTFR [1080p]':i===16?'Famille.2024.mkv':i%20===0?'IMG_'+i+'.mp4':'Film '+i+'.2024.mkv'
      const event={id,v:1,op:'add',clock:i===17?1:i+2,name,parent:i<16?folderId:'',folder:i===17,modified:123,size:512,type:'video/x-matroska',secret:randomId()}
      if(event.folder){event.type='';event.size=0;event.secret=''}
      objects.set(path,await seal(key,encoder.encode(JSON.stringify(event)),path))
    }
    for(let i=0;i<16000;i+=100)await Promise.all(Array.from({length:100},(_,j)=>add(i+j)))
    for(const [id,value] of Object.entries({...config,password})) document.getElementById(id).value=value
    document.getElementById('connect').click()
    return origin
  })
  await manualWeb(page,s3)
  const home=page.locator('#catalog-home'),progress=page.locator('#catalog-progress')
  const rows=page.locator('#entries .entry')
  await rows.first().waitFor()
  console.log('Drive ouvert')
  await page.click('#nav-media')
  await home.waitFor()
  assert.equal(await page.locator('#entries').isVisible(),false)
  assert.equal(await rows.count(),0)
  assert.equal(await page.getByRole('navigation',{name:'Pages de fichiers'}).count(),0)
  await home.getByRole('button',{name:'Classer tous les fichiers',exact:true}).click()
  await progress.getByText('Analyse terminée',{exact:false}).waitFor()
  await home.locator('.mc-card').first().waitFor()
  console.log('Catalogue prêt')
  async function capture(stage,card){
    for(const width of [1366,390]){
      await page.setViewportSize({width,height:900})
      await page.evaluate(()=>window.scrollTo(0,0))
      await page.screenshot({path:'target/qa-rc30/'+stage+'-'+width+'.png'})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      const box=await card.boundingBox()
      console.log(stage,width,box)
      assert.ok(box && box.y>=0 && box.y+box.height<=900 && box.x>=0 && box.x+box.width<=width)
    }
  }
  await capture('media',home.locator('.mc-card').first())
  await page.setViewportSize({width:1366,height:900})
  await page.click('#nav-files')
  await rows.first().waitFor()
  await page.click('#select-files')
  const selected=rows.first().locator('.select-entry')
  await selected.check()
  assert.ok(await selected.isChecked())
  await page.click('#select-files')
  await page.click('#nav-media')
  await home.waitFor()
  await home.locator('summary').filter({hasText:/^Identifier mes médias$/}).click()
  assert.deepEqual(await page.evaluate(()=>window.calls),[])
  await home.getByText('Autoriser les fiches automatiques',{exact:true}).click()
  await page.waitForFunction(()=>window.release!==undefined,null,{timeout:10000})
  // Compare the screen position of the same DOM node, not scrollY.
  const anchor=await home.locator('.mc-rail').last().locator('.mc-card').first().elementHandle()
  const start=await anchor.evaluate(node=>{
    node.scrollIntoView({block:'center'})
    return node.getBoundingClientRect().top
  })
  assert.ok(await page.evaluate(()=>scrollY>0))
  await page.evaluate(()=>window.release())
  await home.locator('.mc-auto').filter({hasText:/1 fiche associée/}).waitFor()
  const end=await anchor.evaluate(node=>node.isConnected?node.getBoundingClientRect().top:null)
  assert.ok(end!==null && Math.abs(start-end)<5,JSON.stringify({start,end}))
  await home.getByRole('button',{name:'Afficher les nouveautés'}).click()
  const verified=home.locator('.mc-rail[aria-label="Vérifiés"] .mc-card[data-verified]').filter({hasText:'Aube'})
  await verified.waitFor()
  assert.equal(await verified.count(),1)
  await capture('automatique',verified)
  assert.deepEqual(await page.evaluate(()=>window.denied),[])
  assert.deepEqual(await page.evaluate(()=>window.calls),['https://api.tvmaze.com/search/shows?q=Aube','https://api.tvmaze.com/shows/123?embed%5B%5D=episodes&embed%5B%5D=cast'])
  assert.deepEqual(errors,[])
  console.log('OK · 16 000 entrées, 16 épisodes, 2 appels TVmaze simulés')
}finally{await browser.close()}
