import {launchFixture} from './launch-fixture.mjs'
import {manualWeb} from './validated-consent.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {mkdir} from 'node:fs/promises'

const app='https://drive.example.org/portable/'
const root=process.env.CATALOG_WEB_DIR || fileURLToPath(new URL('../',import.meta.url))
const browser=await launchFixture()
await mkdir('target/qa-centers',{recursive:true})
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
    window.reads=0
    window.historyWrites=0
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
      if(url.pathname.includes('/data/')) window.reads++
      // Opening the image explicitly records its playback position.
      const path=url.pathname.slice(1)
      if(url.origin===origin && window.reads && params.method==='PUT' && path.startsWith(prefix+'journal/')){
        objects.set(path,params.body)
        window.historyWrites++
        return new Response(null,{status:200})
      }
      if(url.origin!==origin||params.method!=='GET'||url.pathname.includes('/data/')&&!window.openImage) {window.denied.push([params.method,url.origin,url.pathname.split('/')[3]]);throw Error('Sortie interdite')}
      const stem=url.searchParams.get('prefix')
      if(stem!==null){
        const keys=[...objects.keys()].filter(k=>k.startsWith(stem)).sort()
        const offset=Number(url.searchParams.get('continuation-token')||0)
        const page=keys.slice(offset,offset+1000),more=keys.length>offset+1000
        return new Response('<ListBucketResult><Prefix>'+stem+'</Prefix><IsTruncated>'+more+'</IsTruncated>'+(more?'<NextContinuationToken>'+(offset+1000)+'</NextContinuationToken>':'')+'<KeyCount>'+page.length+'</KeyCount>'+page.map(k=>'<Contents><Key>'+k+'</Key><Size>'+objects.get(k).length+'</Size></Contents>').join('')+'</ListBucketResult>')
      }
      if(url.pathname.slice(1)===window.pendingKey) window.readKey=window.pendingKey
      const bytes=objects.get(url.pathname.slice(1))
      return bytes?new Response(bytes):new Response('',{status:404})
    }

    const titles=['Ciel boréal','Entre les pins','Marée basse','Sillage','Aube','Route du nord','Avant la nuit','Le grand voyage','Bivouac','Reflets','Éclaircie','Le retour']
    for(const [type,ext] of [['image/jpeg','jpg'],['audio/mpeg','mp3'],['video/mp4','mp4']]){
      for(const [i,title] of titles.entries()){
        const id=randomId(),secret=randomId(),path=prefix+'journal/'+id
        const event={id,v:1,op:'add',clock:i+1,name:title+'.'+ext,parent:'',folder:false,
          modified:Date.UTC(2023+i%3,6,1),type,size:9000,secret,thumbnail:ext==='jpg'}
        if(event.thumbnail){
          const canvas=document.createElement('canvas')
          canvas.width=240
          canvas.height=180
          const ctx=canvas.getContext('2d')
          const hue=(i*37+185)%360
          const sky=ctx.createLinearGradient(0,0,0,150)
          sky.addColorStop(0,'hsl('+hue+',65%,40%)')
          sky.addColorStop(1,'hsl('+(hue+45)+',80%,82%)')
          ctx.fillStyle=sky
          ctx.fillRect(0,0,240,180)
          ctx.fillStyle='#ffecbf'
          ctx.beginPath()
          ctx.arc(45+i*13,55+i%3*13,23,0,Math.PI*2)
          ctx.fill()
          for(let j=0;j<4;j++){
            ctx.fillStyle='hsl('+hue+',44%,'+(40-j*9)+'%)'
            ctx.beginPath()
            ctx.moveTo(0,180)
            for(let x=0;x<=240;x+=4) ctx.lineTo(x,96+j*20+Math.sin(x/36+i+j)*24)
            ctx.lineTo(240,180)
            ctx.fill()
          }
          const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'))
          const thumb=prefix+'thumb/'+id
          const raw=Uint8Array.from(secret.match(/../g),v=>parseInt(v,16))
          const fileKey=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt'])
          const bytes=new Uint8Array(await blob.arrayBuffer())
          event.size=bytes.length
          const data=prefix+'data/'+id+'/0'
          objects.set(thumb,await seal(fileKey,bytes,thumb))
          objects.set(data,await seal(fileKey,bytes,data))
        }
        objects.set(path,await seal(key,encoder.encode(JSON.stringify(event)),path))
      }
    }
    for(const [id,value] of Object.entries({...config,password})) document.getElementById(id).value=value
    document.getElementById('connect').click()
    return origin
  })
  await manualWeb(page,s3)

  page.setDefaultTimeout(5000)
  await page.locator('#entries .entry').first().waitFor()
  await page.click('#nav-media')
  const home=page.locator('#catalog-home')
  for(const width of [1366,390,320]){
    await page.setViewportSize({width,height:900})
    for(const [name,type] of [['Images','image'],['Musique','music'],['Vidéos','unknown']]){
      await page.locator('#sections').getByRole('button',{name,exact:true}).click()
      await home.locator('.mc-center-head h2').getByText(name,{exact:true}).waitFor()
      const cards=home.locator('.mc-card')
      await cards.first().waitFor()
      if(type==='image') await cards.first().locator('img').waitFor()
      const groups=await home.locator('.mc-rail,.mc-grid').evaluateAll(nodes=>nodes.map(node=>
        [...node.querySelectorAll('.mc-card')].map(card=>card.dataset.target)))
      for(const group of groups) assert.equal(group.length,new Set(group).size)
      const ids=new Set(groups.flat())
      assert.equal(ids.size,12)
      assert.ok(await cards.evaluateAll((all,t)=>all.every(c=>c.dataset.type===t),type))
      assert.equal(await page.locator('#entries .entry').count(),0)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      await page.screenshot({path:'target/qa-centers/'+width+'-'+type+'.png'})
      if(type==='unknown'){
        await home.locator('.mc-footer').getByRole('button',{name:'À identifier · 12',exact:true}).click()
        await home.getByRole('heading',{name:'À identifier · Titres à vérifier · 12'}).waitFor()
        await home.locator('[data-media-back]').first().click()
        await cards.first().waitFor()
      }
      await cards.first().click()
      await home.getByRole('button',{name:type==='image'?'Ouvrir l’image':'Lire',exact:true}).first().waitFor()
      if(type==='image' && width===1366){
        assert.equal(await page.evaluate(()=>window.reads),0)
        await page.evaluate(()=>{window.openImage=true})
        await home.getByRole('button',{name:'Ouvrir l’image'}).click()
        await page.waitForFunction(()=>document.querySelector('.viewer-stage img')?.naturalWidth===240)
        await page.waitForFunction(()=>window.historyWrites===1)
        await page.click('#viewer-close')
        await page.evaluate(()=>{window.openImage=false})
      }
      await home.locator('[data-media-back]').first().click()
      await cards.first().waitFor()
      await home.locator('.mc-searchbar input').fill('zzzintrouvable')
      await home.getByText(/Aucun résultat/).waitFor()
      console.log(width,name,ids.size)
    }
  }
  await page.click('#nav-media')
  await home.locator('.mc-welcome').waitFor()
  await page.click('#lock')
  await page.waitForSelector('#local-login')
  assert.equal(await home.locator('.mc-card').count(),0)
  assert.deepEqual(errors,[])
  assert.deepEqual(await page.evaluate(()=>window.denied),[])
}finally{await browser.close()}
