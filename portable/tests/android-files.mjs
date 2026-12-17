import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import assert from 'node:assert/strict'

const base='http://127.0.0.1:1420/portable/'
const origin='https://appassets.androidplatform.net/portable/'
const browser=await chromium.launch()
try {
  const page=await browser.newPage({serviceWorkers:'block'})
  const modules=new Map()
  for(const name of ['background.js','android-files.js','export-files.js']){
    const response=await page.request.get(base+name)
    assert.ok(response.ok(),name)
    modules.set(name,await response.text())
  }
  await page.route('**/*',route=>{
    const url=route.request().url()
    for(const prefix of [base,origin]){
      if(url===prefix) return route.fulfill({contentType:'text/html',body:'<p>Test</p>'})
      if(url.startsWith(prefix) && modules.has(url.slice(prefix.length)))
        return route.fulfill({contentType:'text/javascript',body:modules.get(url.slice(prefix.length))})
    }
    return route.abort()
  })
  for(const url of [base,origin]){
    await page.goto(url)
    assert.equal(await page.evaluate(async()=>{
      const picker=window.showDirectoryPicker
      await import('./android-files.js')
      const connect=(origin,source)=>window.dispatchEvent(new MessageEvent('message',{
        data:'guuu-files',ports:[new MessageChannel().port1],origin,source
      }))
      connect('https://other.invalid',null)
      connect(location.origin,window)
      if(location.protocol==='http:') connect(location.origin,null)
      return !window.guuuDirectoryPicker && window.showDirectoryPicker===picker
    }),true)
  }

  // The fake SAF endpoint holds only in-memory files and rejects unauthorized reads.
  const result=await page.evaluate(async()=>{
    const {exportFiles}=await import('./export-files.js')
    const {port1,port2}=new MessageChannel()
    const files=new Map(),writers=new Map(),errors=[]
    const part=4*1024**2,fragment=128*1024,target='Album/piste.bin'
    let token,authorized=false,picks=0,releases=0,authorizations=0,maxSize=0
    const offsets=[],lengths=[]
    function check(ok,reason){if(!ok) throw new Error(reason)}
    function request(m){
      const {op,path,offset}=m
      if(op==='pick'){
        check(m.mode==='export','mode')
        if(!picks++) return {ok:false,error:'NotAllowedError'}
        token='test-'+picks
        authorized=false
        return {token}
      }
      check(token && m.token===token,'token')
      const key=path.join('/'),file=files.get(key)
      switch(op){
        case 'release':
          check(!path.length && !writers.size,'release')
          token=null
          releases++
          break
        case 'mkdir': check(key==='Album','mkdir'); break
        case 'touch':
          check(!file,'collision')
          if(key===target) authorized=true
          files.set(key,'')
          break
        case 'authorize':
          check(key===target && files.has('Album/'+m.marker) &&
            (offset===file.length || m.prior===file.length),'authorize')
          authorizations++
          authorized=true
          break
        case 'stat':
          if(file===undefined) return {ok:false,error:'NotFoundError'}
          return {kind:'file',size:file.length,lastModified:1}
        case 'begin':
          check((key!==target || authorized) && offset===(m.keepExistingData?file.length:0),'begin')
          writers.set(key,m.keepExistingData?file:'')
          break
        case 'write': {
          const data=atob(m.data)
          check(data.length<=fragment && writers.get(key).length===offset,'write')
          if(key===target) lengths.push(data.length)
          writers.set(key,writers.get(key)+data)
          break
        }
        case 'read':
          check((key!==target || authorized) && m.length<=fragment,'read')
          return {data:btoa(file.slice(offset,offset+m.length))}
        case 'close': files.set(key,writers.get(key)); writers.delete(key); break
        case 'abort': writers.delete(key); break
        case 'remove':
          check(key.endsWith('.resume') && m.target==='piste.bin','remove')
          files.delete(key)
          break
        default: throw new Error(op)
      }
    }
    port1.onmessage=({data})=>{
      const msg=JSON.parse(data)
      let response
      try { response={id:msg.id,ok:true,...request(msg)} }
      catch(error){errors.push(error.message);response={id:msg.id,ok:false,error:'InvalidStateError'}}
      const reply=JSON.stringify(response)
      const encoder=new TextEncoder()
      maxSize=Math.max(maxSize,encoder.encode(data).length,encoder.encode(reply).length)
      port1.postMessage(reply)
    }
    window.dispatchEvent(new MessageEvent('message',{data:'guuu-files',ports:[port2]}))
    const pick=()=>window.guuuDirectoryPicker()
    const denial=await pick().then(()=>'',error=>error.name)
    const entries=[{id:'a',parent:'',folder:true,name:'Album'},
      {id:'b',parent:'a',name:'piste.bin',size:part+17}]
    async function run(mode){
      const root=await pick()
      const controller=new AbortController()
      const session={
        view:()=>({entries}),
        sealExport:(_,value)=>JSON.stringify(value),
        unsealExport:(_,text)=>JSON.parse(text),
        async *chunks(id,start){
          offsets.push(start)
          if(!start) yield new Uint8Array(part).fill(42)
          yield new Uint8Array(17).fill(7)
        }
      }
      try {
        await exportFiles(session,[entries[0]],root,{
          signal:controller.signal,progress(done){
            if(done===part && mode==='stop') controller.abort()
            if(done===part && mode==='lock') session.locked=true
          }
        })
        return 'ok'
      } catch(error){return error.name==='AbortError'?error.name:error.code}
      finally {await root.release()}
    }
    const stopped=await run('stop')
    check(files.get(target)?.length===part,'prefix')
    const marker=[...files.keys()].find(key=>key.endsWith('.resume'))
    const saved=files.get(marker)
    files.set(marker,'{}')
    check(await run('bad-marker')==='exists' && !authorizations,'invalid marker')
    files.set(marker,saved)
    const resumed=await run('resume')
    const refused=await run('collision')
    const intact=files.size===1 && files.get(target)==='*'.repeat(part)+'\x07'.repeat(17)
    const sizes=lengths.slice()
    files.clear()
    const locked=await run('lock')
    return {denial,stopped,resumed,refused,intact,sizes,offsets,locked,published:files.get(target)?.length,
      maxSize,errors,releases,authorizations}
  })
  assert.deepEqual(result.errors,[])
  assert.ok(result.maxSize<=256*1024)
  assert.deepEqual(result,{denial:'NotAllowedError',stopped:'AbortError',resumed:'ok',refused:'exists',
    intact:true,sizes:[...Array(32).fill(128*1024),17],offsets:[0,1,0],locked:'io',published:0,
    maxSize:result.maxSize,errors:[],releases:5,authorizations:1})
  console.log('Port SAF simulé, reprise, verrouillage et refus OK, message maximal',result.maxSize)
} finally {await browser.close()}
