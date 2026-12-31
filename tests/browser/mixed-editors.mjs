// Two separate profiles, one disposable loopback SQLite journal.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {startBrowserServer} from '../team/browser-server.mjs'

const p95=values=>Math.ceil(values.toSorted((a,b)=>a-b)[Math.ceil(values.length*.95)-1])
export async function editors(browser,root){
  const dir=await mkdtemp(join(root,'mixed-kits-')),kits=join(dir,'kits'),profiles=[],local=[],remote=[]
  let server,finished=false,failed=false,loop,closing,conflicts=0,ack=0,reason=''
  function close(){
    return closing??=(async()=>{
      finished=true
      await loop
      try{
        for(const ctx of profiles){
          await ctx.unrouteAll({behavior:'wait'})
          await ctx.close()
        }
      }finally{
        try{await server?.close()}finally{await rm(dir,{recursive:true,force:true})}
      }
    })()
  }
  async function profile(id){
    const ctx=await browser.newContext({serviceWorkers:'block'})
    profiles.push(ctx)
    ctx.setDefaultTimeout(15000)
    ctx.on('weberror',()=>{failed=true})
    await ctx.route('**/*',async route=>{
      const req=route.request()
      if(new URL(req.url()).origin!==server.url){failed=true;return route.abort()}
      if(req.method()!=='POST')return route.continue()
      if(req.postData()?.includes('MIXED_'))failed=true
      try{
        await delay(25)
        const response=await route.fetch({maxRedirects:0,timeout:10000})
        try{
          const path=new URL(req.url()).pathname
          // Only the first signed snapshot at a given frontier can win.
          // Its rejection never excuses a missing edit or a mismatched read.
          if(path==='/snapshot' && response.status()===409)conflicts++
          else if(!response.ok()){failed=true;reason=path+' '+response.status()}
          else if(path==='/append')ack++
          await delay(25)
          await route.fulfill({response})
        }finally{await response.dispose()}
      }catch{failed=true;await route.abort()}
    })
    const page=await ctx.newPage()
    await page.goto(server.url)
    await page.setInputFiles('#kit',join(kits,id+'-1.json'))
    await page.locator('#editor').waitFor()
    return page
  }
  const seen=(page,text)=>page.waitForFunction(value=>document.querySelector('#editor')?.value===value,text)
  try{
    execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits],{stdio:'ignore'})
    server=await startBrowserServer(join(kits,'relay.json'))
    const a=await profile('alice'),b=await profile('bob')
    let text='MIXED_SEED',round=0
    await a.fill('#editor',text)
    await seen(b,text)
    // A prefix and a suffix give an unambiguous expected Yjs merge.
    async function edit(page,peer,token,first){
      const field=page.locator('#editor')
      await field.press(first?'Control+Home':'Control+End')
      const start=performance.now()
      await page.keyboard.insertText(token)
      assert((await field.inputValue()).includes(token))
      local.push(performance.now()-start)
      await peer.waitForFunction(t=>document.querySelector('#editor')?.value.includes(t),token)
      remote.push(performance.now()-start)
    }
    loop=(async()=>{
      do{
        round++
        const left='MIXED_A'+round+';',right='MIXED_B'+round+';'
        await Promise.all([edit(a,b,left,true),edit(b,a,right,false)])
        text=left+text+right
        await Promise.all([seen(a,text),seen(b,text)])
      }while(!finished&&!failed)
    })().catch(e=>{failed=true;reason=e.name})
    return {close,async stop(){
      finished=true
      await loop
      const summary={round,ack,conflicts,local:local.length,remote:remote.length,reason}
      assert(!failed && remote.length===2*round && local.length===remote.length,JSON.stringify(summary))
      assert.equal(ack,remote.length+1,'Une publication par insertion et une pour la valeur initiale')
      const fresh=await profile('reader')
      await seen(fresh,text)
      assert(!failed,'Relecture indépendante refusée')
      for(const page of [a,b])assert(await page.inputValue('#editor')===text)
      return {ack,conflicts,edits:remote.length,rounds:round,rttMs:50,localP95Ms:p95(local),remoteP95Ms:p95(remote)}
    }}
  }catch{
    await close()
    throw Error('Initialisation des éditeurs refusée')
  }
}
