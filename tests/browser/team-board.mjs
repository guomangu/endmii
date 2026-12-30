import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,rm,realpath,stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

// Keep both synthetic kits and Chromium profiles outside every Git checkout.
const scratch=await realpath(tmpdir())
for(let dir=scratch;;dir=dirname(dir)){
  const git=join(dir,'.git')
  try{
    if(!(await stat(git)).isFile()) await stat(join(git,'HEAD'))
    throw Error('TMPDIR doit être hors du dépôt')
  }catch(error){
    if(error.code!=='ENOENT')throw error
  }
  if(dirname(dir)===dir)break
}
process.env.TMPDIR=scratch
const root=await mkdtemp(join(tmpdir(),'team-board-'))
const kits=join(root,'kits')
const errors=[],frames=[],replies=[]
let service,browser
async function profile(id,width=1280){
  const page=await browser.newPage({viewport:{width,height:1350}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  page.on('request',r=>{
    if(new URL(r.url()).origin!==service.url) errors.push('Destination inattendue')
    if(r.method()==='POST') frames.push(r.postData())
  })
  page.on('response',r=>{
    if(r.request().method()==='POST') replies.push(r.text().catch(()=>''))
  })
  await page.goto(service.url)
  await page.setInputFiles('#kit',join(kits,id+'.json'))
  await page.locator('#editor:visible,#project-panel:visible').first().waitFor()
  return page
}
const project='PROJET_394',parent='LOT_462',prior='PREALABLE_735',child='ETAPE_837'
const card=(page,name)=>page.locator('#project-board button[data-id]').filter({hasText:name})
const archived=page=>page.locator('#project-archive-status',{hasText:'Projet archivé'}).waitFor()
async function create(page,name,setup){
  await page.click('#project-new')
  await page.fill('#project-title',name)
  if(setup)await setup()
  await page.click('#project-save')
  await page.locator('#project-form').waitFor({state:'hidden'})
  return card(page,name).getAttribute('data-id')
}
const milestone='LIVRAISON_379',due='2031-08-19'
const lane=(page,status)=>page.locator('#project-board > div[data-status="'+status+'"]')
const row=(page,title)=>page.locator('#project-board .project-row').filter({hasText:title})
const mark=page=>page.locator('#project-milestones .milestone').filter({hasText:milestone})
async function order(page,status,ids){
  await page.waitForFunction(({status,ids})=>{
    const cards=document.querySelectorAll('#project-board [data-status="'+status+'"] .project-card[data-id]')
    return cards.length===ids.length && ids.every((id,i)=>cards[i].dataset.id===id)
  },{status,ids})
}
async function columns(page,expected){
  await page.waitForFunction(values=>{
    const nodes=document.querySelectorAll('#project-board > div[data-status]')
    return nodes.length===values.length && values.every((value,i)=>nodes[i].dataset.status===value)
  },expected)
}
async function acknowledged(page,gesture){
  const board=page.locator('#project-board[aria-busy="false"]')
  await board.waitFor()
  const previous=await page.locator('#board-status').getAttribute('data-ack')
  assert.match(previous,/^\d+$/)
  await gesture()
  await page.locator('#board-status[data-ack="'+(Number(previous)+1)+'"]',
    {hasText:'Modification enregistrée'}).waitFor()
  await board.waitFor()
}
async function drag(page,target){
  const grip=row(page,child).locator('.project-drag')
  await page.locator('#project-board').evaluate(node=>node.scrollIntoView({block:'center'}))
  await grip.hover()
  const start=await grip.boundingBox(),end=await target.boundingBox()
  for(const box of [start,end]){
    assert(box.y>0 && box.y+box.height<page.viewportSize().height)
  }
  const x=end.x+end.width/2,y=end.y+end.height/3
  await page.mouse.down()
  await page.mouse.move(start.x+start.width/2+10,start.y+start.height/2,{steps:5})
  await page.mouse.move(x,y,{steps:32})
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))))
  await page.mouse.move(x+1,end.y+5,{steps:5})
  await acknowledged(page,()=>page.mouse.up())
}
async function key(button){
  await acknowledged(button.page(),async()=>{
    assert(await button.isEnabled())
    await button.press('Enter')
  })
}
async function locked(page){
  for(const selector of ['#milestone-new','.milestone-edit','.project-right','.project-drag','.column-left']){
    assert.equal(await page.locator(selector+':visible').count(),0,selector)
  }
}
async function progress(page,done){
  const regex=new RegExp(done+'\\s*/\\s*2')
  await mark(page).locator('[data-progress]').filter({hasText:regex}).waitFor()
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  service=await startBrowserServer(join(kits,'relay.json'))
  browser=await chromium.launch()
  const [admin,a]=await Promise.all([profile('admin-1'),profile('alice-1')])
  await admin.click('#project-create summary')
  await admin.fill('#project-name',project)
  await admin.click('#project-init')
  const x=await create(admin,parent),y=await create(admin,prior),z=await create(admin,child)
  await order(a,'todo',[x,y,z])
  await admin.click('#milestone-new')
  await admin.fill('#milestone-title',milestone)
  await admin.fill('#milestone-due',due)
  await admin.selectOption('#milestone-tasks',[x,z])
  await acknowledged(admin,()=>admin.click('#milestone-save'))
  await progress(a,0)
  // Drop before the first task, then move the same card to an empty lane.
  await drag(a,card(a,parent))
  await order(admin,'todo',[z,x,y])
  await drag(a,lane(a,'doing').locator('.project-lane'))
  await order(admin,'doing',[z])
  await key(row(admin,prior).locator('.project-up'))
  await order(a,'todo',[y,x])
  await key(row(a,prior).locator('.project-down'))
  await order(admin,'todo',[x,y])
  await key(row(admin,child).locator('.project-right'))
  await progress(a,1)
  await order(a,'done',[z])
  await key(lane(a,'doing').locator('.column-left'))
  const layout=['doing','todo','done']
  await columns(admin,layout)
  await key(row(admin,parent).locator('.project-right'))
  await order(a,'done',[z,x])
  await progress(a,2)
  const reader=await profile('reader-1')
  await progress(reader,2)
  await locked(reader)
  await admin.click('#project-archive')
  await archived(a)
  await locked(a)
  const fresh=await profile('bob-1')
  await archived(fresh)
  await columns(fresh,layout)
  await order(fresh,'done',[z,x])
  await progress(fresh,2)
  await locked(fresh)
  await admin.click('#project-archive')
  await mark(fresh).locator('.milestone-edit').click()
  assert.equal(await fresh.inputValue('#milestone-title'),milestone)
  assert.equal(await fresh.inputValue('#milestone-due'),due)
  assert.deepEqual(await fresh.locator('#milestone-tasks').evaluate(el=>Array.from(el.selectedOptions,o=>o.value).sort()),[x,z].sort())
  await fresh.click('#milestone-cancel')
  await mark(admin).locator(".milestone-edit").click()
  await admin.fill("#milestone-title","BROUILLON_734")
  await key(row(fresh,child).locator('.project-left'))
  await progress(admin,1)
  await order(admin,'todo',[y,z])
  await admin.locator("#milestone-conflict",{hasText:/changé/}).waitFor()
  assert.equal(await admin.inputValue("#milestone-title"),"BROUILLON_734")
  assert(await admin.isDisabled("#milestone-save"))
  const responses=await Promise.all(replies)
  assert(responses.some(body=>body.includes('"cipher"')))
  for(const body of [...frames,...responses])
    for(const secret of [project,parent,prior,child,milestone,due,'PRIVATE KEY'])assert(!body.includes(secret))
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'tableau, glisser-déposer, clavier, jalons et réouverture OK')
}finally{
  await browser?.close()
  await service?.close()
  await rm(root,{recursive:true,force:true})
}
