import assert from 'node:assert/strict'
import {launchFixture} from './launch-fixture.mjs'
import {base,origin,storage,unexpected} from './mock-s3.mjs'

const browser=await launchFixture({loopback:true})
const page=await browser.newPage({serviceWorkers:'block'})
page.setDefaultTimeout(10000)
let writes=0
page.on('pageerror',err=>unexpected.push(err.name))
await page.route('**/*',route=>{
  if(route.request().method()==='PUT') writes++
  return storage(route)
})
const choose=async(id='upload-folder')=>{
  if(!await page.isVisible('#'+id)) await page.click('#import-toggle')
  await page.click('#'+id)
}
const expectFeedback=async text=>page.locator('#import-feedback').filter({hasText:text}).waitFor()
const confirm=async n=>{
  await page.click('#import-confirm')
  await page.locator('#transfer-list [data-state="complete"]').nth(n-1).waitFor({state:'attached'})
}
try{
  await page.goto(base)
  await page.selectOption('#mode','create')
  const fields={url:origin,region:'eu-west-4',username:'demo',password:'fictional-secret',accessKey:'example',secretKey:'example-secret'}
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.evaluate(()=>document.addEventListener('portable-active',event=>{window.testSession=event.detail},{once:true}))
  await page.click('#connect')
  await page.check('#ack')
  // Account creation also initializes encrypted catalog settings after Drive appears.
  const settingsReady=page.waitForResponse(response=>response.request().method()==='PUT'
    && response.url().startsWith(origin+'/') && response.url().includes('/catalog/settings-v1/') && response.ok())
  await page.click('#continue')
  await page.waitForSelector('#drive')
  await settingsReady
  const before=writes
  // The host can return a flat selection even when the directory attribute exists.
  for(const relative of ['', 'Essai/fichier.txt']){
    await page.evaluate(path=>{
      const click=HTMLInputElement.prototype.click
      HTMLInputElement.prototype.click=function(){
        if(this.id!=='folders') return click.call(this)
        HTMLInputElement.prototype.click=click
        const file=new File(['ok'],'fichier.txt')
        Object.defineProperty(file,'webkitRelativePath',{value:path})
        Object.defineProperty(this,'files',{value:[file]})
        this.dispatchEvent(new Event('change'))
      }
    },relative)
    await choose()
    if(!relative){
      await expectFeedback('sans leur arborescence')
      assert.ok(await page.isVisible('#import-alternative'))
    }else{
      await page.waitForSelector('#import-review[open]')
      assert.ok(await page.isVisible('#import-empty'))
      await page.keyboard.press('Escape')
      await expectFeedback('avant envoi')
    }
    assert.equal(writes,before)
  }
  await page.evaluate(()=>{
    window.mock={opened:0,closed:0,mode:'cancel'}
    window.guuuPickDirectory=async({signal})=>{
      mock.opened++
      if(mock.mode==='cancel') return null
      if(mock.mode==='hold') await new Promise(resolve=>{mock.resume=resolve})
      if(mock.mode==='blocked') throw Object.assign(new Error('Source illisible.'),{code:'guuu_directory'})
      const empty=mock.mode==='empty'
      const directories=empty?['Vide']:['Essai GUUU','Essai GUUU/Musique','Essai GUUU/Musique/Été','Essai GUUU/Vidéos','Essai GUUU/Vide']
      const files=empty?[]:['Musique/Été/commun.txt','Vidéos/commun.txt','notes.txt','Vidéos/zéro.bin'].map((path,i)=>{
        const file=new File([i===3?'':String(i)],path.split('/').at(-1))
        Object.defineProperty(file,'webkitRelativePath',{value:'Essai GUUU/'+path})
        return file
      })
      return {files,directories,async verify(){
        if(mock.mode==='moved'){
          const original=testSession.folderView.bind(testSession)
          testSession.folderView=folder=>{
            const view=original(folder)
            if(view.trail.length) view.trail.at(-1).id='same-name-new-destination'
            return view
          }
        }
        if(mock.mode==='changed') throw Object.assign(new Error('Source modifiée.'),{code:'guuu_directory'})
      },close:()=>{mock.closed++;mock.aborted=signal.aborted}}
    }
  })
  const mode=value=>page.evaluate(value=>{mock.mode=value},value)
  await choose()
  await expectFeedback('annulée')
  await mode('blocked')
  await choose()
  await expectFeedback('Source illisible.')
  await mode('hold')
  await choose()
  assert.ok(await page.isDisabled('#upload-files'))
  await page.click('#cancel-picker')
  await page.evaluate(()=>mock.resume())
  await page.waitForFunction(()=>mock.closed===1 && mock.aborted)
  assert.equal(writes,before)
  // A provider can return focus without dispatching change or cancel.
  await page.evaluate(()=>{
    const click=HTMLInputElement.prototype.click
    HTMLInputElement.prototype.click=function(){
      HTMLInputElement.prototype.click=click
      window.stalePicker=this
    }
  })
  await choose('upload-files')
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  const wait=page.waitForEvent('filechooser')
  await page.click('#retry-picker')
  await page.evaluate(()=>stalePicker.dispatchEvent(new Event('cancel')))
  await (await wait).setFiles({name:'libre.txt',mimeType:'text/plain',buffer:Buffer.from('x')})
  await page.locator('.entry .open').filter({hasText:'libre.txt'}).waitFor()
  await mode('tree')
  const checkpoint=writes
  await page.setViewportSize({width:320,height:680})
  await choose()
  await page.waitForSelector('#import-review[open]')
  assert.equal(await page.textContent('#import-root'),'Essai GUUU')
  assert.match(await page.textContent('#import-counts'),/4 fichiers · 5 dossiers .*3 o/)
  assert.match(await page.textContent('#import-destination'),/demo .*Mon Drive/)
  assert.ok(await page.isHidden('#import-empty'))
  assert.ok(await page.locator('#import-review').evaluate(el=>el.scrollWidth<=el.clientWidth))
  await page.click('#import-cancel')
  assert.equal(writes,checkpoint)
  await choose()
  await confirm(2)
  await mode('empty')
  await choose()
  await confirm(3)
  // Reimporting an empty folder keeps its identity and records a second batch.
  const roots=()=>page.evaluate(()=>testSession.view().entries
    .filter(e=>e.folder && !e.parent && e.name==='Vide').map(e=>e.id))
  const original=await roots()
  assert.equal(original.length,1)
  await choose()
  await confirm(4)
  assert.equal(await page.evaluate(()=>mock.closed),5)
  assert.deepEqual(await roots(),original)
  assert.equal(await page.locator('#transfer-list [data-state="complete"]').filter({hasText:'Import · Vide'}).count(),2)
  assert.equal(await page.locator('.entry .open').filter({hasText:'Vide'}).count(),1)
  await page.locator('.entry .open').filter({hasText:'Essai GUUU'}).click()
  for(const name of ['Musique','Vidéos','Vide','notes.txt'])
    await page.locator('.entry .open').filter({hasText:name}).waitFor()
  await mode('changed')
  const beforeChange=writes
  await choose()
  await page.click('#import-confirm')
  await page.locator('#transfer-list [data-state="failed"]').filter({hasText:'Source modifiée.'}).waitFor({state:'attached'})
  assert.equal(writes,beforeChange)
  await mode('moved')
  await choose()
  await page.click('#import-confirm')
  await page.locator('#transfer-list [data-state="failed"]').filter({hasText:'Destination modifiée.'}).waitFor({state:'attached'})
  assert.equal(writes,beforeChange)
  await page.evaluate(()=>{delete testSession.folderView})
  await mode('hold')
  await choose()
  const final=writes
  await page.click('#lock')
  await page.evaluate(()=>mock.resume())
  await page.waitForFunction(()=>mock.closed===8 && mock.aborted)
  assert.equal(writes,final)
  assert.ok(await page.isHidden('#import-review'))
  assert.deepEqual(unexpected,[])
}finally{
  await browser.close()
}
