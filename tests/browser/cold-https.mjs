import assert from 'node:assert/strict'
import {withStore} from './synthetic-https.mjs'

await withStore(async ({newPage,config,stats,delayMs,protocol})=>{
  const page=await newPage()
  for(const [id,value] of Object.entries(config))await page.fill('#'+id,value)
  const timeout=30000+600*delayMs
  await page.evaluate(()=>{
    document.querySelector('#connect').addEventListener('click',()=>{
      const start=performance.now()
      const timer=new MutationObserver(()=>{
        const elapsed=Math.round(performance.now()-start)
        if(document.querySelector('#early-folders button')?.getClientRects().length)
          window.firstFolderMs ??= elapsed
        if(document.querySelector('#entries .open')?.getClientRects().length){
          window.navigationMs=elapsed
          timer.disconnect()
        }
      })
      timer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']})
    },{once:true,capture:true})
  })
  await page.click('#connect')
  await page.waitForFunction(()=>window.navigationMs!==undefined||document.querySelector('#error').textContent,null,{timeout})
  const {firstFolderMs,navigationMs}=await page.evaluate(()=>({firstFolderMs:window.firstFolderMs,navigationMs:window.navigationMs}))
  const {pages,pre,get,missing,peak}=stats()
  console.log({protocol,delayMs,firstFolderMs,navigationMs,pages,pre,get,missing,peak,err:await page.textContent('#error')})
  assert.equal(await page.locator('#entries .open').count(),25)
  await page.click('#nav-media')
  await page.locator('#sections button').filter({hasText:'Vidéos'}).click()
  console.log(await page.textContent('#count'))
  assert.match(await page.textContent('#count'),/^1380 /)
  assert.deepEqual(pages,[1000,405])
  assert.equal(get,1409)
  assert.ok(pre>0)
  assert.equal(missing,0)
  assert.ok(firstFolderMs<navigationMs && navigationMs<timeout)
})
