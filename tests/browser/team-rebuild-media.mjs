import {interruptedRebuild} from './interrupted-rebuild.mjs'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {testPort} from './test-port.mjs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

import {createRequire} from "node:module"
const {jsPDF}=createRequire(new URL("../studio/package.json",import.meta.url))("jspdf")
const marker='TEXTE_PDF_PRIVE_825',note='Annotation privée 862'
const original=new jsPDF({unit:'pt',format:[300,400]})
original.text(marker,20,40)
const bytes=Buffer.from(original.output('arraybuffer'))
const pdf=(page,id)=>page.frameLocator('#pdf-frame').locator('#pdf-'+id)
const state=(page,text)=>pdf(page,'team-status').filter({hasText:text}).waitFor()
async function open(page,buffer=bytes){
  await pdf(page,'file').setInputFiles({name:'source-privee.pdf',mimeType:'application/pdf',buffer})
  await pdf(page,'canvas').waitFor()
  assert.equal(await pdf(page,'canvas').evaluate(()=>self.origin),'null')
}

const paragraph='PARAGRAPHE_72652',updated='EDITION_95951',cell='CELLULE_31029'
const field=(page,name)=>page.locator('#rich-editor .rich-'+name).first()
const waitValue=(page,name,text)=>page.waitForFunction(([name,text])=>
  document.querySelector('#rich-editor .rich-'+name)?.value===text,[name,text])
async function edit(page,name,text){
  const ack=page.waitForResponse(r=>r.url().endsWith('/append') && r.ok())
  await field(page,name).fill(text)
  await ack
}
async function annotate(page,text){
  await pdf(page,'comment').fill(text)
  await pdf(page,'canvas').click({position:{x:50,y:80}})
  await pdf(page,'list').locator('li',{hasText:text}).waitFor()
}
for(const kind of ['rich','pdf'])await scenario(kind)

async function scenario(kind){
  const root=await mkdtemp(join(tmpdir(),'team-rebuild-'+kind+'-'))
  const kits=join(root,'kits'),source=join(root,'source'),archive=join(root,'archive')
  const fresh=join(root,'fresh'),destination=join(root,'destination'),credentials=join(root,'rescue.guuu')
  const kit=(id,dir=kits)=>join(dir,id+'.json')
  const password=randomBytes(32).toString('hex')
  const errors=[],traffic=[],responses=[],secrets=[marker,note,paragraph,cell,updated,password,'PRIVATE KEY',bytes.toString('base64')]
  const browser=await chromium.launch()
  let server
  function run(tool,...args){
    const lines=tool==='rescue'?2:['history','rebuild'].includes(tool)?1:0
    return execute(tool,args,lines?(password+'\n').repeat(lines):undefined)
  }
  function execute(tool,args,input){
    const file=fileURLToPath(new URL('../team/browser-'+tool+'.mjs',import.meta.url))
    const result=spawnSync(process.execPath,[file,...args],{stdio:'pipe',timeout:30000,input})
    if(result.error || result.signal || !result.stdout || !result.stderr)throw Error('Exécution interrompue')
    for(const bytes of [result.stdout,result.stderr]){
      if(input && bytes.includes(input.trim().split('\n')[0]))throw Error('Secret exposé')
      traffic.push(bytes)
    }
    if(result.status!==0)throw Error('Commande refusée : '+tool)
    return result.stdout
  }
  async function fingerprint(dir){
    const digest=createHash('sha256')
    for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      const path=join(dir,entry.name)
      digest.update(entry.name)
      if(entry.isDirectory()) digest.update(await fingerprint(path))
      else{
        assert(entry.isFile())
        const bytes=await readFile(path)
        traffic.push(bytes)
        digest.update(bytes)
      }
    }
    return digest.digest('hex')
  }
  async function profile(id,dir=kits){
    const page=await browser.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog',dialog=>dialog.accept())
    page.on('request',req=>{
      const url=new URL(req.url())
      if(url.origin!==server.url) errors.push('Destination inattendue')
      if(req.method()==='POST')traffic.push(req.postDataBuffer())
    })
    page.on('response',res=>{
      if(res.request().method()==='POST')
        responses.push(res.body().then(bytes=>traffic.push(bytes)).catch(()=>{}))
    })
    await page.goto(server.url)
    const data=JSON.parse(await readFile(kit(id,dir)))
    for(const [,key] of [...data.keys,...data.commentKeys,...data.presenceKeys])secrets.push(key,Buffer.from(key,'base64'))
    await page.setInputFiles('#kit',kit(id,dir))
    await page.locator('#editor:visible,#rich-editor:visible,#pdf-frame:visible').first().waitFor()
    return page
  }
  async function stop(){
    await Promise.all(browser.contexts().map(context=>context.close()))
    await server.close()
    server=null
  }
  try{
    run('kits','--selective',kits)
    const port=await testPort()
    server=await startBrowserServer(kit('relay'),{directory:source,create:true,port})
    const admin=await profile('admin-1')
    if(kind==='rich'){
      await admin.click('#rich-init')
      await edit(admin,'paragraph',paragraph)
      await admin.click('#rich-add-table')
      await edit(admin,'cell',cell)
      await waitValue(await profile('alice-1'),'cell',cell)
    }else{
      await admin.click('#pdf-start')
      await open(admin)
      await admin.click('#pdf-confirm')
      await state(admin,/annotations synchronisées/)
      const alice=await profile('alice-1')
      await open(alice)
      await state(alice,/annotations synchronisées/)
      await annotate(alice,note)
      await pdf(admin,'list').locator('li',{hasText:note}).waitFor()
    }
    await stop()
    run('backup','save',kits,source,archive)
    const baseline=await fingerprint(archive)
    await fingerprint(source)
    run('rescue',kits,archive,credentials)
    traffic.push(await readFile(credentials))
    for(const dir of [source,kits]){
      await rm(dir,{recursive:true})
      await assert.rejects(readdir(dir),{code:'ENOENT'})
    }
    const {total,digest,kind:format}=JSON.parse(run('history',credentials,archive,'--list'))
    assert.equal(format,kind)
    assert(total>=2)
    assert.equal(digest,createHash('sha256').update(await readFile(join(archive,'archive.sqlite'))).digest('hex'))
    await interruptedRebuild(kind==='rich'?'kits':'directory',[credentials,archive,String(total),fresh,destination,String(port)],{password,traffic,run})
    for(const reopened of [false,true]){
      server=await startBrowserServer(undefined,{directory:destination,create:false})
      const page=await profile('admin-1',fresh)
      await page.locator('#recovery-info').waitFor()
      assert.equal(await page.textContent('#recovery-count'),String(total))
      assert.equal(await page.textContent('#recovery-digest'),digest)
      if(kind==='rich'){
        await waitValue(page,'paragraph',reopened?updated:paragraph)
        await waitValue(page,'cell',cell)
        if(!reopened)await edit(page,'paragraph',updated)
      }else{
        await open(page)
        await state(page,/annotations synchronisées/)
        const annotations=pdf(page,'list').locator('li')
        await annotations.filter({hasText:note}).filter({hasText:'Historique · alice'}).waitFor()
        if(!reopened)await annotate(page,updated)
        await annotations.filter({hasText:updated}).filter({hasText:'admin'}).waitFor()
        assert.equal(await annotations.count(),2)
      }
      await stop()
    }
    assert.equal(await fingerprint(archive),baseline)
    await fingerprint(destination)
    await Promise.all(responses)
    assert.equal(errors.length,0)
    for(const secret of secrets)assert(!traffic.some(frame=>frame?.includes(secret)),'Fuite de donnée privée')
    console.log('OK · reconstruction, édition et réouverture',kind)
  }finally{
    await browser.close()
    await server?.close()
    await rm(root,{recursive:true,force:true})
  }
}
