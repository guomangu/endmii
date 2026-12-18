import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

// No OS protocol handler. Reject the clipboard operation before any launch.
export async function desktopAction(browser,web,link,panel,storage){
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(10000)
  const unexpected=[]
  await page.route('**/*',async route=>{
    const url=route.request().url()
    const file=url.slice(web.length)||'index.html'
    const types={js:'text/javascript',css:'text/css',html:'text/html',webmanifest:'application/manifest+json',png:'image/png'}
    if(!url.startsWith(web) || !/^[a-z0-9-]+\.(js|css|html|webmanifest|png)$/.test(file)){
      unexpected.push('network')
      return route.abort()
    }
    await route.fulfill({contentType:types[file.split('.').pop()],body:await readFile(new URL('../'+file,import.meta.url))})
  })
  await page.addInitScript(()=>{
    window.copies=[]
    Object.defineProperty(navigator,'clipboard',{value:{async writeText(value){
      window.copies.push(value)
      throw new DOMException('Denied','NotAllowedError')
    }}})
  })
  if(storage) page.once('dialog',d=>d.message().includes(storage)?d.accept():d.dismiss())
  await page.goto(link)
  const button=page.locator('#'+panel+' .desktop-open')
  await button.waitFor()
  assert.equal(await button.innerText(),'Copier et ouvrir GUUU')
  for(const allow of [false,true]){
    page.once('dialog',d=>allow && d.message().includes(new URL(web).origin)?d.accept():d.dismiss())
    await button.click()
    assert.ok(await page.evaluate(({link,allow})=>allow?
      window.copies.length===1 && window.copies[0]===link:window.copies.length===0,{link,allow}))
  }
  assert.match(await button.innerText(),/impossible/)
  assert.deepEqual(unexpected,[])
  await page.close()
}
