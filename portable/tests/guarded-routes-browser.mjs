import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {guardRoutes,closeRouted,closeRoutes} from './guarded-routes.mjs'

const site='https://drive.example.invalid/portable/'
const asset='catalog-page.js'
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
const context=await browser.newContext({serviceWorkers:'block'})
let escapes=0
// Even a broken guard must not let Chromium leave the fixture.
await context.route('**/*',route=>{escapes++;return route.abort()})

async function scenario(fail){
  const page=await context.newPage()
  const error=new Error('Échec de routage témoin')
  const gate=Promise.withResolvers()
  const entered=Promise.withResolvers()
  let requests=0,late=0,fulfilled=false
  const server=createServer(async(req,res)=>{
    requests++
    entered.resolve(req.url)
    await gate.promise
    res.writeHead(200,{'Content-Type':'text/javascript'})
    res.end('/* synthetic */')
  })
  server.listen(0,'127.0.0.1')
  try{
    await once(server,'listening')
    const url='http://127.0.0.1:'+server.address().port+'/'+asset
    await guardRoutes(page,async route=>{
      const req=route.request()
      if(req.url()===site)return route.fulfill({contentType:'text/html',body:'<!doctype html>'})
      if(req.url()!==site+asset || req.method()!=='GET'){
        late++
        return route.abort()
      }
      const response=await route.fetch({url,maxRedirects:0})
      if(fail)throw error
      await route.fulfill({response})
      fulfilled=true
    })
    await page.goto(site)
    await page.evaluate(name=>{void fetch(name).catch(()=>{})},asset)
    const timeout=setTimeout(()=>entered.reject(new Error('Requête locale absente')),15000)
    try{assert.equal(await entered.promise,'/'+asset)}finally{clearTimeout(timeout)}
    const closing=fail?closeRoutes(browser):closeRouted(page)
    const result=fail?assert.rejects(closing,err=>err instanceof AggregateError && err.errors.length===1 && err.errors[0]===error):closing
    // A second request is a deterministic barrier while route.fetch is pending.
    // It must be refused without invoking the fixture or falling through.
    try{
      const blocked=await page.evaluate(()=>fetch('late.js').then(()=>false,()=>true))
      assert.ok(blocked)
      assert.equal(late,0)
      assert.equal(escapes,0)
      assert.equal(page.isClosed(),false)
      assert.equal(fulfilled,false)
    }finally{
      gate.resolve()
      await result
    }
    assert.equal(fulfilled,!fail)
    assert.ok(page.isClosed())
    assert.equal(requests,1)
  }finally{
    gate.resolve()
    server.close()
    server.closeAllConnections()
  }
}
try{
  await scenario(false)
  await scenario(true)
  assert.ok(!browser.isConnected())
  assert.equal(escapes,0)
  console.log('Fermeture Chromium · requête en vol, refus tardif et erreur de routage vérifiés')
}finally{await browser.close()}
