import {captureScreen} from './capture.mjs'
import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {chromium} from 'playwright'

const base='http://127.0.0.1:19417/portable/'
const output=new URL('../../target/rc17/',import.meta.url)
await mkdir(output,{recursive:true})
const browser=await chromium.launch()
try {
  for (const width of [320,1440]) {
    const page=await browser.newPage({viewport:{width,height:800},serviceWorkers:'block'})
    const report={width,chromium:browser.version(),blocked:0,errors:[]}
    page.on('pageerror',err=>report.errors.push(err.name))
    page.on('response',res=>{if(res.status()>=400) report.errors.push(res.status())})
    page.on('requestfailed',()=>report.errors.push('network'))
    await page.route('**/*',route=>{
      const req=route.request()
      if(req.method()==='GET' && req.url().startsWith(base)) return route.continue()
      report.blocked++
      return route.abort()
    })
    try {
      await page.goto(base)
      await page.locator('#connect').waitFor({state:'visible',timeout:5000})
      Object.assign(report,await page.evaluate(()=>{
        const entries=['navigation','resource'].flatMap(type=>performance.getEntriesByType(type))
        return {readyMs:Math.round(performance.now()),entries:entries.length,
          transferBytes:entries.reduce((sum,e)=>sum+e.transferSize,0)}
      }))
      await captureScreen(page,{path:new URL(width+'-login.png',output).pathname,fullPage:true})
      await page.locator('#mode').selectOption('create')
      assert.equal(await page.locator('#password').getAttribute('autocomplete'),'new-password')
      await captureScreen(page,{path:new URL(width+'-create.png',output).pathname,fullPage:true})
      assert.equal(report.blocked,0)
      assert.deepEqual(report.errors,[])
    } catch (error) {
      report.failure=error.name
      throw error
    } finally {
      console.log(JSON.stringify(report))
      await writeFile(new URL(width+'.json',output),JSON.stringify(report,null,2))
      await page.close()
    }
  }
} finally {
  await browser.close()
}
