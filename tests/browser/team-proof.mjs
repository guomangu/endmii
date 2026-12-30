import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'
import {teamClient} from '../team/client.mjs'

const root=await mkdtemp(join(tmpdir(),'team-proof-'))
const kits=join(root,'kits')
const file=id=>join(kits,id+'.json')
const load=async id=>JSON.parse(await readFile(file(id),'utf8'))
const errors=[]
let server,author,first,second
const fresh=id=>chromium.launchPersistentContext(join(root,id),{headless:true})
const marker='TEXTE_FICTIF_149'
let expected=marker

async function request(route,token,body){
  const res=await fetch(server.url+'/'+route,{
    method:'POST',headers:{Origin:server.url,Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(body)
  })
  assert.equal(res.status,200)
  return res.json()
}

async function open(context,{hot=false,quota=false,denied=false,kit='reader-1',frontier=130}={}){
  const page=await context.newPage()
  page.setDefaultTimeout(12000)
  const pulls=[]
  let latest=0
  page.on('pageerror',error=>errors.push(error.message))
  page.on('request',req=>{
    if(req.url().endsWith('/pull') && req.postDataJSON().channel==='text') pulls.push(req.postDataJSON().after)
    if(req.url().endsWith('/latest')) latest++
  })
  if(quota) await page.addInitScript(()=>{
    for(const method of ['put','add']){
      const fn=IDBObjectStore.prototype[method]
      IDBObjectStore.prototype[method]=function(...args){
        if(this.transaction.db.name==='guuu-team-proof-v1'){
          window.injected=true
          throw new DOMException('Test de quota','QuotaExceededError')
        }
        return fn.apply(this,args)
      }
    }
  })
  await page.goto(server.url)
  await page.setInputFiles('#kit',file(kit))
  if(denied){
    await page.locator('#status').filter({hasText:/accès refusé/i}).waitFor()
    assert.equal(await page.locator('#editor').isVisible(),false)
  }else{
    await page.locator('#editor').waitFor()
    assert.equal(await page.inputValue('#editor'),expected)
    assert.equal(await page.locator('#snapshot-status').getAttribute('data-local'),String(hot))
    assert.deepEqual(pulls,hot?[frontier]:[0,128,frontier])
    if(quota) assert.equal(await page.evaluate(()=>window.injected),true)
  }
  assert.equal(latest,1)
  return {page,pulls:pulls.slice()}
}

async function tamper(page,secret){
  const dump=await page.evaluate(async()=>{
    const read=req=>new Promise((resolve,reject)=>{
      req.onsuccess=()=>resolve(req.result)
      req.onerror=()=>reject(req.error)
    })
    const db=await read(indexedDB.open('guuu-team-proof-v1'))
    try{
      const tx=db.transaction(['keys','proofs'],'readwrite')
      const records=tx.objectStore('proofs')
      const [keys,addresses,values]=await Promise.all([
        read(tx.objectStore('keys').getAll()),read(records.getAllKeys()),read(records.getAll())])
      if(keys.length!==1 || keys[0].extractable || keys[0].algorithm.name!=='AES-GCM')
        throw Error('Clé locale absente ou exportable')
      const row=values[0]
      row.cipher[0]^=1
      await read(records.put(row,addresses[0]))
      await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error)})
      return JSON.stringify([addresses,values],(_,v)=>ArrayBuffer.isView(v)?new TextDecoder().decode(v):v)
    }finally{db.close()}
  })
  for(const token of [marker,secret.doc,secret.token,secret.keys[0][1],'PRIVATE KEY']) assert.equal(dump.includes(token),false)
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  server=await startBrowserServer(file('relay'))
  const data=await load('admin-1')
  const key=await crypto.subtle.importKey('raw',Buffer.from(data.keys[0][1],'base64'),'AES-GCM',false,['encrypt','decrypt'])
  author=teamClient({...data,keys:new Map([[1,key]]),request})
  await author.insert(0,marker)
  for(let i=1;i<130;i++) await author.insert(author.text.length,'x')
  await author.sync()
  assert.equal(await author.saveSnapshot(),130)
  await author.insert(author.text.length,' après')
  await author.sync()
  expected=author.text
  first=await fresh('first')
  const cold=await open(first)
  await first.close()
  first=await fresh('first')
  const warm=await open(first,{hot:true})
  await tamper(warm.page,await load('reader-1'))
  await warm.page.close()
  await (await open(first)).page.close()
  await (await open(first,{hot:true})).page.close()
  await (await open(first,{kit:'alice-1'})).page.close()
  second=await fresh('second')
  await (await open(second,{quota:true})).page.close()
  await (await open(second)).page.close()
  await (await open(second,{hot:true})).page.close()
  assert.equal(await author.saveSnapshot(),131)
  await (await open(first,{frontier:131})).page.close()
  await (await open(first,{frontier:131,hot:true})).page.close()
  const {org,space,doc,device,epoch}=data
  await request('revoke',data.token,{org,space,doc,device,epoch,generation:1,target:'reader'})
  await open(first,{denied:true})
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({chromium:first.browser().version(),operations:131,cold:cold.pulls,warm:warm.pulls}))
}finally{
  author?.close()
  await first?.close()
  await second?.close()
  await server?.close()
  await rm(root,{recursive:true,force:true})
}
