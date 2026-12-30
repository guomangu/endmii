import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'
import {startSyncLab} from './sync-lab.mjs'

const root=await mkdtemp(join(tmpdir(),'team-transfer-'))
const kits=join(root,'kits')
const kit=name=>join(kits,name+'.json')
const browser=await chromium.launch()
const lab=await startSyncLab()
let server
const errors=[],frames=[]
const profilePass='profil synchronisé fictif',pass='mot de transfert distinct'
const title='Cahier privé 824',back='retour confidentiel 572'
const fields={heading:['Titre secret 72'],paragraph:['Paragraphe 68 🌿'],item:['Liste 125','Liste 313','Liste 449'],
  cell:['Case 763','Case 632','Case 921','Case 319']}
const edited={...fields,paragraph:['Modification équipe 421']}
const status=(page,id,text)=>page.locator('#'+id,{hasText:text}).waitFor()
const upload=buffer=>({name:'copie.guuu',mimeType:'application/octet-stream',buffer})
function damaged(bytes){
  const copy=Buffer.from(bytes)
  copy[Math.floor(copy.length/2)]^=1
  return copy
}
async function pageFor(id){
  const page=await browser.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  page.on('request',req=>{if(req.postData()) frames.push(req.postData())})
  await page.goto(id?server.url:lab.url)
  if(id){
    await page.setInputFiles('#kit',kit(id+'-1'))
    await page.locator('#editor:visible,#rich-editor:visible').first().waitFor()
  }else{
    await page.fill('#password',profilePass)
    await page.click('#unlock')
    await page.locator('#workspace').waitFor()
  }
  return page
}
async function verify(page,expected,personal=false){
  await page.waitForFunction(({expected,title,personal})=>{
    const root=document.querySelector('#rich-editor')
    const name=personal?root.querySelector('.rich-title')?.value:document.querySelector('#rich-title')?.textContent
    return name===title && Object.entries(expected).every(([kind,values])=>{
      const inputs=root.querySelectorAll('.rich-'+kind)
      return inputs.length===values.length && values.every((value,index)=>inputs[index].value===value)
    })
  },{expected,title,personal})
  assert.deepEqual(await page.locator('#rich-editor .rich-block').evaluateAll(nodes=>nodes.map(n=>n.dataset.type)),
    ['heading','paragraph','list','table'])
}
async function download(page,prefix,password){
  await page.fill('#'+prefix+'-password',password)
  const [file]=await Promise.all([page.waitForEvent('download'),page.click(prefix==='rich-export'?'#rich-export':'#team-export')])
  assert.equal(await page.inputValue('#'+prefix+'-password'),'')
  return readFile(await file.path())
}
async function preview(page,bytes,personal=false,fail=false){
  const prefix=personal?'team':'transfer'
  await page.setInputFiles('#'+prefix+'-file',upload(bytes))
  const password=personal?'#team-import-password':'#transfer-password'
  await page.fill(password,personal?back:pass)
  if(personal || fail)await page.click('#'+prefix+'-preview')
  else{
    // The second file has the same name. A refresh starts between press and release.
    const button=page.locator('#transfer-preview')
    await button.click({trial:true})
    await button.hover()
    await page.mouse.down()
    const held=Promise.withResolvers()
    const timeout=setTimeout(()=>held.reject(new Error('Relecture du journal absente')),15000)
    try{
      await page.route('**/pull',route=>held.resolve(route),{times:1})
      const route=await held.promise
      try{
        await page.mouse.up()
      }finally{await route.continue()}
    }finally{clearTimeout(timeout)}
  }
  await status(page,personal?'team-import-status':'transfer-status',fail?/illisible|incompatible/:/Aperçu privé|Vérifiez le contenu/)
  assert.equal(await page.inputValue(password),'')
  const shown=await page.inputValue('#'+prefix+'-text')
  if(fail)assert.equal(shown,'')
  else for(const value of Object.values(personal?edited:fields).flat())assert(shown.includes(value))
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  server=await startBrowserServer(kit('relay'))
  const p=await pageFor()
  await p.click('#new-rich')
  await p.fill('#name','Source 381')
  await p.fill('.rich-title',title)
  for(const kind of ['heading','paragraph','list','table','item','item'])await p.click('.rich-add-'+kind)
  for(const [kind,values] of Object.entries(fields))
    for(const [i,value] of values.entries())await p.locator('.rich-'+kind).nth(i).fill(value)
  await status(p,'status','Brouillon enregistré')
  await p.click('#create')
  await status(p,'status','Note créée')
  await verify(p,fields,true)
  const bytes=await download(p,'team',pass)
  const [alice,reader]=await Promise.all([pageFor('alice'),pageFor('reader')])
  assert(!await reader.isVisible('#transfer'))
  await preview(alice,damaged(bytes),false,true)
  await preview(alice,bytes)
  await alice.click('#transfer-confirm')
  await Promise.all([alice,reader].map(page=>verify(page,fields)))
  assert(!await reader.isEditable('.rich-paragraph'))
  assert(!await reader.isVisible('#rich-export'))
  await alice.fill('.rich-paragraph',edited.paragraph[0])
  await verify(reader,edited)
  const returned=await download(alice,'rich-export',back)
  await alice.click('#close')
  await alice.locator('#kit').waitFor()
  assert.equal(await alice.locator('#rich-editor textarea').count(),0)
  assert.equal(await alice.textContent('#rich-title'),'')
  await preview(p,damaged(returned),true,true)
  await preview(p,returned,true)
  await p.click('#lock')
  await p.locator('#password').waitFor()
  assert.equal(await p.inputValue('#team-text'),'')
  const fresh=await pageFor()
  await preview(fresh,returned,true)
  await fresh.click('#team-cancel')
  assert.equal(await fresh.locator('#list button').count(),1)
  for(const message of ['Copie importée','Déjà importée']){
    await preview(fresh,returned,true)
    await fresh.click('#team-confirm')
    await status(fresh,'team-import-status',message)
    await verify(fresh,edited,true)
    assert.equal(await fresh.locator('#list button').count(),2)
  }
  await fresh.locator('#list button',{hasText:'Source 381'}).first().click()
  await verify(fresh,fields,true)
  for(const secret of [title,pass,profilePass,back,...Object.values(fields).flat(),...edited.paragraph]){
    assert(!bytes.includes(secret)&&!returned.includes(secret))
    assert(!frames.some(frame=>frame.includes(secret)))
  }
  assert.deepEqual(errors,[])
  console.log('Document riche personnel → équipe → notes, intégrité, droits et dédoublonnage OK')
}finally{
  await browser.close()
  await lab.close()
  await server?.close()
  await rm(root,{recursive:true,force:true})
}
