// Only use the visible OIDC flow. Never persist screenshots, tokens or wire data.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

const {chromium}=createRequire(new URL('../../tests/browser/package.json',import.meta.url))('playwright')
const {jsPDF}=createRequire(new URL("../../tests/studio/package.json",import.meta.url))("jspdf")
const marker='TEXTE_PDF_PRIVE_825',note='Annotation privée 862'
const original=new jsPDF({unit:'pt',format:[300,400]})
original.text(marker,20,40)
const bytes=Buffer.from(original.output('arraybuffer'))
const other=Buffer.from(bytes)
assert(other.includes(marker))
other[other.indexOf(marker)]=65
const pdf=(page,id)=>page.frameLocator('#pdf-frame').locator('#pdf-'+id)
const state=(page,text)=>pdf(page,'team-status').filter({hasText:text}).waitFor()
async function open(page,buffer=bytes){
  await pdf(page,'file').setInputFiles({name:'source-privee.pdf',mimeType:'application/pdf',buffer})
  await pdf(page,'canvas').waitFor()
  assert.equal(await pdf(page,'canvas').evaluate(()=>self.origin),'null')
}
async function prepare(page,tool,x,y,u=x,v=y){
  await pdf(page,'tool').selectOption(tool)
  const canvas=pdf(page,'canvas')
  await canvas.waitFor()
  await canvas.evaluate(node=>node.scrollIntoView({block:'center',inline:'center'}))
  await canvas.hover({trial:true})
  const {width,height}=await canvas.evaluate(node=>({width:node.width,height:node.height}))
  const box=await canvas.boundingBox()
  const point=(px,py)=>{
    const left=box.x+px*box.width/width,top=box.y+py*box.height/height
    const viewport=page.viewportSize()
    assert(left>0 && left<viewport.width && top>0 && top<viewport.height,tool+' hors écran')
    return [left,top]
  }
  const start=point(x,y),end=point(u,v)
  await page.mouse.move(...start)
  assert(await canvas.evaluate(node=>node.matches(':hover')),tool+' hors du canevas')
  assert(await pdf(page,'tool').isEnabled())
  return async()=>{
    await page.mouse.down()
    if(tool!=='note')await page.mouse.move(...end,{steps:12})
    await page.mouse.up()
  }
}
async function verify(page){
  const list=pdf(page,'list')
  for(const text of [note,'Surlignage','Tracé libre'])await list.getByText(text,{exact:false}).waitFor()
  assert.equal(await list.locator('li').count(),3)
  await pdf(page,'export:enabled').waitFor()
  const canvas=pdf(page,'canvas')
  await canvas.waitFor()
  const [red,yellow,blue]=await canvas.evaluate(node=>{
    const ctx=node.getContext('2d')
    return [[40,80],[100,200],[200,250]].map(([x,y])=>[...ctx.getImageData(x,y,1,1).data].slice(0,3))
  })
  assert.deepEqual(red,[178,64,17])
  assert(yellow[0]>245 && yellow[1]>220 && yellow[2]>140 && yellow[2]<165)
  assert.deepEqual(blue,[21,87,176])
}

async function download(page,button,name){
  const [file]=await Promise.all([page.waitForEvent('download'),pdf(page,button).click()])
  try{
    assert.equal(file.suggestedFilename(),name)
    return readFileSync(await file.path())
  }finally{await file.delete()}
}
export async function pdfFlow(url,keys){
  const browser=await chromium.launch()
  const viewer=url+'/team-pdf.html'
  const authors=new Set(),replies=[]
  const privateValues=[marker,note,'source-privee.pdf','%PDF-',bytes.toString('base64').slice(0,64),'PRIVATE KEY']
  let fault=false,initialized=false
  const path=id=>join(keys,id+'-1.json')
  async function login(page,id){
    await page.setInputFiles('#kit',path(id))
    const [popup]=await Promise.all([page.context().waitForEvent('page'),page.click('#oidc-login')])
    const finished=page.waitForResponse(url+'/login/finish')
    await popup.click('#'+id)
    assert.equal((await finished).status(),200)
    await page.locator('#workspace').waitFor()
  }
  async function profile(id){
    const kit=JSON.parse(readFileSync(path(id),'utf8'))
    for(const ring of [kit.keys,kit.commentKeys,kit.presenceKeys])privateValues.push(...ring.map(([,key])=>key))
    const ctx=await browser.newContext({viewport:{width:1280,height:850}})
    ctx.setDefaultTimeout(15000)
    ctx.on('weberror',()=>{fault=true})
    ctx.on('request',req=>{
      const target=new URL(req.url()),body=req.postData()??''
      if(target.protocol!=='http:' || target.hostname!=='127.0.0.1' || target.hash ||
        (target.origin===url && target.search) ||
        privateValues.some(v=>body.includes(v)||req.url().includes(v)))fault=true
      if(target.pathname==='/initialize'||target.pathname==='/append'){
        const message=req.postDataJSON()
        if(!message.cipher || !message.signature || message.device!==id)fault=true
        if(target.pathname==='/initialize')initialized=message.v===5
        else if(message.v===6)authors.add(id)
        else fault=true
      }
    })
    ctx.on('response',response=>{
      if(response.request().method()==='POST' && response.url().startsWith(url+'/pull'))
        replies.push(response.text().then(body=>{
          if(privateValues.some(v=>body.includes(v)))fault=true
          return body.includes('"cipher"')
        },()=>false))
    })
    const page=await ctx.newPage()
    const response=await page.goto(url+'/team-axum')
    assert((await response.headerValue('content-security-policy')).includes('frame-src '+viewer))
    await login(page,id)
    return page
  }
  try{
    const [admin,a,b]=await Promise.all(['admin','alice','bob'].map(profile))
    assert.equal((await admin.request.get(viewer)).status(),403)
    for(const file of ['viewer.js','studio.css'])assert.equal((await admin.request.get(url+'/'+file)).status(),404)
    const loaded=admin.waitForResponse(viewer)
    await admin.click('#pdf-start')
    const frame=await loaded
    assert.equal(frame.status(),200)
    const policy=await frame.headerValue('content-security-policy')
    for(const item of ["default-src 'none'","connect-src 'none'","frame-ancestors 'self'","sandbox allow-scripts allow-downloads"])
      assert(policy.split(';').map(v=>v.trim()).includes(item))
    assert.match(policy,/script-src 'sha256-[\w+/]{43}=' 'wasm-unsafe-eval';/)
    assert.match(policy,/style-src 'sha256-[\w+/]{43}=';/)
    assert.equal(await admin.getAttribute('#pdf-frame','sandbox'),'allow-scripts allow-downloads')
    await open(admin)
    await admin.click('#pdf-confirm')
    await Promise.all([open(a),open(b)])
    await Promise.all([admin,a,b].map(page=>state(page,/annotations synchronisées/)))
    await pdf(admin,'comment').fill(note)
    const gestures=await Promise.all([
      prepare(admin,'note',40,80),
      prepare(a,'highlight',60,180,140,220),
      prepare(b,'ink',150,250,250,250)
    ])
    await Promise.all(gestures.map(gesture=>gesture()))
    await Promise.all([admin,a,b].map(verify))
    const reader=await profile('reader')
    await open(reader,other)
    await state(reader,/Autre révision/)
    assert.equal(await pdf(reader,'list').locator('li').count(),0)
    assert(await pdf(reader,'tool').isDisabled())
    await pdf(reader,'lock').click()
    await open(reader)
    await state(reader,/lecture seule/)
    await verify(reader)
    assert(await pdf(reader,'comment').isDisabled())
    assert(await pdf(reader,'tool').isDisabled())
    const copy=await download(a,'export','copie-annotee.pdf')
    assert(copy.subarray(0,5).equals(Buffer.from('%PDF-')) && copy.includes('/DCTDecode') && !copy.equals(bytes))
    assert((await download(a,'original','original.pdf')).equals(bytes))
    await a.click('#close')
    await a.locator('#kit:enabled').waitFor()
    assert.equal(await a.locator('#pdf-frame').count(),0)
    assert(!await a.isVisible('#workspace'))
    await login(a,'alice')
    await open(a)
    await verify(a)
    assert(initialized && authors.size===3 && !authors.has('reader'))
    assert((await Promise.all(replies)).some(Boolean))
    assert(!fault)
    console.log('Chromium Axum · PDF local isolé, annotations concurrentes, révision, droits, export et reprise vérifiés')
  }catch(error){
    const line=error.stack?.match(/pdf-flow\.mjs:(\d+)/)?.[1]
    throw Error('Échec Axum PDF ligne '+(line??'?'))
  }finally{await browser.close()}
}

// The recovery reader must supply the restored file, not the producer's bytes.
export async function recoveryPdf(page,path,fresh){
  const {writeFileSync}=await import('node:fs')
  if(!fresh){
    writeFileSync(path,bytes,{mode:0o600,flag:'wx'})
    await page.click('#pdf-start')
  }
  const original=readFileSync(path)
  if(fresh){
    const changed=Buffer.from(original)
    changed[changed.indexOf(marker)]=65
    await open(page,changed)
    await state(page,/Autre révision/)
    assert.equal(await pdf(page,'list').locator('li').count(),0)
    await pdf(page,'lock').click()
  }
  await open(page,original)
  if(!fresh)await page.click('#pdf-confirm')
  await state(page,/annotations synchronisées/)
  if(!fresh){
    await pdf(page,'comment').fill(note)
    const sent=page.waitForResponse(r=>r.url().endsWith('/append') && r.ok())
    await (await prepare(page,'note',40,80))()
    await sent
  }
  await pdf(page,'list').getByText(note,{exact:false}).waitFor()
  assert.equal(await pdf(page,'list').locator('li').count(),1)
  assert(original.equals(readFileSync(path)))
}
