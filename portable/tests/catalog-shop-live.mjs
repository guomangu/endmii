import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import assert from 'node:assert/strict'
if(process.env.ENDMII_LIVE_ITUNES!=='1') process.exit(0)
const b=await chromium.launch()
try{
 const page=await b.newPage({serviceWorkers:'block'})
 const origin='http://127.0.0.1:1420'
 let count=0
 page.on('requestfailed',r=>console.log(r.failure()))
 page.on('response',r=>{if(r.url().includes('itunes.apple.com')) console.log(r.status(),r.headers()['content-type'],r.headers()['access-control-allow-origin'])})
 await page.route('**/*',r=>{
   const url=new URL(r.request().url())
   if(url.origin===origin&&url.pathname==='/') return r.fulfill({contentType:'text/html',body:'<!doctype html><body>'})
   if(url.origin===origin && /^\/portable\/[-a-z0-9]+\.js$/.test(url.pathname)) return r.continue()
   if(url.href==='https://itunes.apple.com/search?term=Mozart&media=music&entity=album&country=FR&limit=5'&&++count===1)return r.continue()
   return r.abort()
 })
 await page.goto(origin)
 await page.evaluate(async()=>{
  const {configureOnline,onlineRequest}=await import('/portable/catalog-transport.js')
  const {shopPanel}=await import('/portable/catalog-shop-panel.js')
  const session={id:'synthetic',signal:new AbortController().signal}
  configureOnline(session,{enabled:true,profile:'standard',providers:['itunes']})
  shopPanel(document.body,{kind:'music',title:'Mozart',enabled:id=>id==='itunes',allowed:()=>true,
    request:spec=>onlineRequest(session,{...spec,taskId:'synthetic',groupId:'sample'}),signal:session.signal})
 })
 await page.getByText('Consulter iTunes France').click()
 await page.getByText('Autoriser cette recherche iTunes').click()
 await page.waitForFunction(()=>!document.body.innerText.includes('Recherche en cours'))
 assert.equal(count,1)
 assert.ok(await page.locator('a').count()>0)
 assert.equal(await page.locator('img,audio,video').count(),0)
 console.log('Calls:',count,'Links:',await page.locator('a').count(),await page.locator('[role=status]').innerText())
}finally{await b.close()}
