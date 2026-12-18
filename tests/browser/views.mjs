import {chromium} from 'playwright'
import {storage,base,origin,unexpected} from '../../portable/tests/mock-s3.mjs'
import {join,resolve} from 'node:path'
import {access,mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const archive=process.argv[2]
const source=archive?resolve(archive):fileURLToPath(new URL('../../portable/',import.meta.url))
await access(join(source,'index.html'))
const output=new URL(archive?'../../target/views-zip/':'../../target/views/',import.meta.url)
await mkdir(output,{recursive:true})
const filename='Au bord du lac — enregistrement de démonstration — '+ 'été'.repeat(18)+'.wav'
function tone(){
  const rate=8000,bytes=rate*2*10
  const wav=Buffer.alloc(44+bytes)
  wav.write('RIFF')
  wav.writeUInt32LE(36+bytes,4)
  wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20)
  wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(rate,24)
  wav.writeUInt32LE(rate*2,28)
  wav.writeUInt16LE(2,32)
  wav.writeUInt16LE(16,34)
  wav.write('data',36)
  wav.writeUInt32LE(bytes,40)
  for(let i=0;i<bytes/2;i++) wav.writeInt16LE(Math.round(400*Math.sin(2*Math.PI*440*i/rate)),44+2*i)
  return wav
}

const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  const page=await browser.newPage({serviceWorkers:'block',deviceScaleFactor:2,
    locale:'fr-FR',reducedMotion:'reduce',colorScheme:'light'})
  page.setDefaultTimeout(15000)
  page.on('pageerror',err=>unexpected.push(err.name))
  await page.context().route('**/*',route=>{
    const url=route.request().url()
    if(url.startsWith(base)){
      const file=url.slice(base.length)||'index.html'
      if(!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(file)) return route.abort()
      return route.fulfill({path:join(source,file)})
    }
    return storage(route)
  })
  await page.goto(base)
  assert.ok(await page.evaluate(()=>devicePixelRatio===2 && matchMedia('(prefers-reduced-motion: reduce)').matches))
  async function capture(name,selector){
    const sizes=[[320,844],[360,844],[390,844],[768,920],[1280,920],[1920,920],[844,390]]
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height})
      const colorScheme=width===360 || width===1280?'dark':'light'
      await page.emulateMedia({colorScheme})
      await page.waitForFunction(mode=>document.documentElement.dataset.theme===mode,colorScheme)
      await page.evaluate(()=>window.scrollTo(0,0))
      if(selector) await page.locator(selector).first().scrollIntoViewIfNeeded()
      const delta=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
      await page.screenshot({path:fileURLToPath(new URL(name+'-'+width+'.png',output)),animations:'disabled',
        mask:[page.locator('#link-url:visible, #link-qr:visible, #recovery-key:visible, #recovery-reference:visible')]})
      assert.ok(delta<=1,name+' '+width+' déborde de '+delta+' px')
    }
    await page.setViewportSize({width:1280,height:920})
    console.log(name,'OK')
  }
  async function focused(id){
    await page.waitForFunction(id=>{
      const el=document.activeElement
      if(el.id!==id || !el.matches(':focus-visible')) return false
      const {x,y,width,height}=el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(x+width/2,y+height/2))
    },id)
  }
  await capture('connexion')
  const mode=page.locator('#mode')
  assert.equal(await mode.inputValue(),'login')
  assert.notEqual(await mode.locator('option:checked').innerText(),'Se connecter')
  assert.notEqual(await mode.evaluate(el=>el.labels[0].firstChild.textContent.trim()),'Accès')
  await page.selectOption('#mode','create')
  for(const [id,value] of Object.entries({url:origin,region:'eu-west-4',username:'demo-owner',
    accessKey:'demo-access',secretKey:'demo-secret',password:'fictive-pass-12345'})) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  await page.click('#continue')
  await page.waitForSelector('#drive')
  await page.click('#import-toggle')
  await page.click('#mkdir')
  await page.fill('#folder-name','Sorties')
  await page.click('#new-folder .primary')
  await page.locator('.entry .open').filter({hasText:'Sorties'}).click()
  if(!await page.isVisible('#upload-files')) await page.click('#import-toggle')
  const chooser=page.waitForEvent('filechooser')
  await page.click('#upload-files')
  await (await chooser).setFiles({name:filename,mimeType:'audio/wav',buffer:tone()})
  const row=page.locator('.entry').filter({hasText:filename})
  await row.waitFor()
  await capture('drive','.entry')
  await page.setViewportSize({width:320,height:844})
  const clipped=await page.locator('#destinations, #sections').evaluateAll(groups=>{
    const truncated=[]
    for(const group of groups){
      const bounds=group.getBoundingClientRect()
      for(const button of group.querySelectorAll('button:not([hidden])')){
        const box=button.getBoundingClientRect()
        if(!box.width || box.left<Math.max(0,bounds.left)-1 ||
           box.right>Math.min(innerWidth,bounds.right)+1 ||
           button.scrollWidth>button.clientWidth+1) truncated.push(button.innerText)
      }
    }
    return truncated
  })
  assert.deepEqual(clipped,[])
  await page.focus('#nav-home')
  for(const name of ['files','media','shares','settings']){
    await page.keyboard.press('Tab')
    await focused('nav-'+name)
  }
  await page.setViewportSize({width:1280,height:920})
  await row.locator('.open').click()
  const audio=page.locator('dialog.guuu-viewer audio')
  await audio.waitFor()
  await audio.evaluate(a=>a.pause())
  await capture('lecteur','dialog.guuu-viewer')
  await page.keyboard.press('Escape')
  await audio.waitFor({state:'hidden'})
  await page.fill('#search','lac')
  await row.waitFor()
  await page.click('#select-files')
  await row.locator('.select-entry').check()
  await page.click('#share-selection')
  await page.waitForSelector('#link-ttl')
  const summary=await page.innerText('#link-summary')
  assert.match(summary,/\b1 fichier\b/)
  assert.doesNotMatch(summary,/\(s\)|\b0 dossier/)
  assert.doesNotMatch(await page.innerText('#link-dialog'),/option avancée[^\n]*service[^\n]*avancé/i)
  await capture('partage','#link-ttl')
  await page.setViewportSize({width:320,height:390})
  await page.focus('#link-ttl')
  for(const id of ['link-phrase','link-create','link-close']){
    await page.keyboard.press('Tab')
    await focused(id)
  }
  assert.ok(await page.locator('#link-dialog').evaluate(el=>el.scrollTop>0))
  await page.setViewportSize({width:1280,height:920})
  await page.keyboard.press('Escape')
  await page.waitForSelector('#link-ttl',{state:'hidden'})
  assert.ok(await row.locator('.select-entry').isChecked())
  const destinations=page.locator('#destinations > button[data-destination]')
  assert.deepEqual(await destinations.evaluateAll(nodes=>nodes.map(el=>el.getAttribute('aria-label')||el.innerText.trim())),
    ['Accueil','Fichiers','Médias','Partages','Paramètres'])
  async function checkFiles(){
    assert.equal(await page.getAttribute('#nav-files','aria-current'),'page')
    await row.waitFor()
    assert.equal(await page.inputValue('#search'),'lac')
    assert.ok(await row.locator('.select-entry').isChecked())
  }
  await checkFiles()
  for(const [name,label] of [['home','Favoris'],['media','Musique'],['shares',null]]){
    await page.click('#nav-'+name)
    assert.equal(await page.getAttribute('#nav-'+name,'aria-current'),'page')
    if(label){
      await page.locator('#sections button').filter({hasText:label}).waitFor()
      assert.ok(await page.isHidden('#account-tools'))
      assert.equal(await page.isVisible('.lists'),name==='media')
    }else{
      assert.ok(await page.isHidden('#sections'))
      assert.ok(await page.isVisible('#open-link-drive'))
      assert.ok(await page.isHidden('#category-appearance'))
    }
    await page.click('#destination-back')
    await checkFiles()
  }
  await page.focus('#nav-home')
  await page.keyboard.press('Tab')
  assert.ok(await page.locator('#nav-files').evaluate(el=>el===document.activeElement))
  await page.keyboard.press('End')
  assert.ok(await page.locator('#nav-settings').evaluate(el=>el===document.activeElement))
  await page.keyboard.press('Enter')
  assert.equal(await page.getAttribute('#nav-settings','aria-current'),'page')
  await page.click('#category-appearance > summary')
  await capture('parametres','#category-appearance > summary')
  for(const [key,value] of [['density','compact'],['size','large'],['view','grid']]){
    await page.selectOption('#display-'+key,value)
    await page.waitForFunction(([k,v])=>document.documentElement.dataset[k]===v,[key,value])
  }
  const start=page.locator('#display-start')
  assert.deepEqual(await start.locator('option').evaluateAll(nodes=>nodes.map(el=>el.value).sort()),['files','home','media'])
  await start.selectOption('media')
  await page.click('#destination-back')
  await checkFiles()
  await page.fill('#search','')
  assert.equal(await page.innerText('#heading'),'Sorties')
  await page.addStyleTag({content:'html { zoom: 200% }'})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.deepEqual(unexpected,[])
}finally{
  await browser.close()
}
