import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {startDriveLab} from './drive-lab.mjs'

const app=await startDriveLab()
const browser=await chromium.launch()
const page=await browser.newPage({viewport:{width:1440,height:970}})
page.setDefaultTimeout(7000)
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
await page.route('**/*',route=>{
  if(new URL(route.request().url()).origin===app.url) return route.continue()
  errors.push('requête externe')
  return route.abort()
})
await page.addInitScript(()=>{delete window.showSaveFilePicker})
await page.addInitScript(()=>document.addEventListener('portable-active',e=>window.owner=e.detail))
const status=text=>page.locator('#copy-status').filter({hasText:text}).waitFor()
const editor=page.locator('#copy-editor')
async function edit(file='Essai.md'){
  await page.locator('.entry').filter({hasText:file}).locator('.edit-copy').click()
  await page.fill('#copy-password','essai local uniquement')
  await page.click('#copy-open')
}
const change=index=>page.evaluate(i=>{
  const account=document.querySelector('#account')
  account.selectedIndex=i
  account.dispatchEvent(new Event('change'))
},index)
try{
  await page.goto(app.url)
  assert.equal(await page.locator('#drive-lab').count(),0)
  assert.doesNotMatch(await (await fetch(app.url+'/app.js')).text(),/editCopy|setupLab/)
  await page.goto(app.url+'/?documents=1')
  await page.locator('.edit-copy').first().waitFor()
  assert.equal(await page.locator('.edit-copy').count(),2)
  assert.equal(await page.locator('.entry').filter({hasText:'Exclu.bin'}).locator('.edit-copy').count(),0)
  for(const version of [1,2]){
    if(version===2) await change(1)
    await edit()
    await status('Copie locale ouverte')
    const initial='# Démo v'+version+'\nNote fictive\n'
    assert.equal(await editor.inputValue(),initial)
    await editor.fill(initial+'modifié')
    await status('Brouillon enregistré')
    await page.keyboard.press('Escape')
    await edit()
    await status('Brouillon récupéré')
    assert.equal(await editor.inputValue(),initial+'modifié')
    await page.click('#copy-save')
    await status('Version enregistrée')
    await page.click('#copy-export')
    await status('Copie exportée')
    const contents=await page.evaluate(async()=>{
      const results={}
      for(const e of owner.folderView('').entries.filter(e=>e.name.endsWith('.md'))){
        const blob=await owner.read(e.id)
        results[e.name]=new TextDecoder('utf-8',{ignoreBOM:true}).decode(await blob.arrayBuffer())
      }
      return results
    })
    const original='\uFEFF'+initial.replace('\n','\r\n')
    assert.equal(contents['Essai.md'],original)
    assert.equal(Object.keys(contents).length,2)
    assert.equal(contents[Object.keys(contents).find(n=>n.startsWith('Copie-'))],original+'modifié')
    await page.selectOption('#copy-history',{index:1})
    await page.click('#copy-restore')
    await status('Version restaurée')
    assert.equal(await editor.inputValue(),initial)
    assert.equal(await page.locator('#copy-history option').count(),3)
    await page.click('#copy-close')
    const [download]=await Promise.all([
      page.waitForEvent('download'),
      page.locator('.entry').filter({hasText:'Copie-'}).locator('.download').click()
    ])
    assert.equal(await readFile(await download.path(),'utf8'),original+'modifié')
  }
  await page.evaluate(()=>{
    const read=owner.read.bind(owner)
    owner.read=async id=>{
      const blob=await read(id)
      await new Promise(resolve=>window.resumeRead=resolve)
      return blob
    }
  })
  await edit('Note.txt')
  await page.waitForFunction(()=>!!window.resumeRead)
  await change(0)
  await page.evaluate(()=>window.resumeRead())
  await page.locator('#copy-panel').waitFor({state:'detached'})
  await edit('Note.txt')
  await status('Copie locale ouverte')
  assert.equal(await editor.inputValue(),'Texte v1')
  await editor.fill('brouillon privé')
  await status('Brouillon enregistré')
  await page.dispatchEvent('#lock','click')
  await page.locator('#copy-panel').waitFor({state:'detached'})
  await page.click('#reopen-1')
  await page.waitForFunction(()=>owner.version===1&&!owner.locked)
  await edit('Note.txt')
  await status('Brouillon récupéré')
  assert.equal(await editor.inputValue(),'brouillon privé')
  assert.deepEqual(errors,[])
  console.log('Drive local v1/v2, originaux, versions, brouillon, réponses tardives et verrouillage OK')
}catch(error){
  console.error(errors,await page.locator('#copy-status').allTextContents())
  throw error
}finally{
  await browser.close()
  await app.close()
}
