import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {captureScreen} from './capture.mjs'

const browser=await chromium.launch()
try{
  const page=await browser.newPage({viewport:{width:480,height:320}})
  await page.setContent(`<style>body{font:16px monospace}div,input{display:block;width:360px;height:24px}#text{width:90px;white-space:nowrap}</style>
    <div id="public">Public</div><div id="text"></div><input><div id="pair"></div>
    <div title="GUUU_PRIVATE_CANARY_title"></div><div data-private></div><div id="handoff-qr"></div><input id="password" type="text">`)
  async function shot(value){
    await page.evaluate(value=>{
      document.querySelector('#text').textContent='GUUU_PRIVATE_CANARY_'+value
      document.querySelector('input').value='#access='+value
      document.querySelector('#pair').textContent='#pair='+value
      document.querySelector('[title]').textContent=value
      document.querySelector('[data-private]').textContent=value
      document.querySelector('#handoff-qr').textContent=value
      document.querySelector('#password').value=value
    },value)
    return captureScreen(page,{animations:'disabled'})
  }
  const styles=await page.locator('style').count()
  const first=await shot('AAAA')
  assert.ok(await page.locator('#text').evaluate(el=>el.scrollWidth>el.clientWidth))
  assert.equal(await page.locator('#text').evaluate(el=>getComputedStyle(el).opacity),'1')
  assert.ok(first.equals(await shot('BBBB')))
  await page.locator('#public').evaluate(el=>el.textContent='Visible')
  assert.ok(!first.equals(await shot('BBBB')))
  // PNG deliberately rejects quality, after the temporary mask is installed.
  await assert.rejects(captureScreen(page,{type:'png',quality:80}),/quality/i)
  assert.equal(await page.locator('style').count(),styles)
  assert.equal(await page.locator('#text').evaluate(el=>getComputedStyle(el).opacity),'1')
  assert.ok(await page.evaluate(()=>Array.from(document.querySelectorAll('*')).every(node=>
    node.getAttributeNames().every(name=>!name.startsWith('data-guuu-mask-')))))
  console.log('Masquage Chromium vérifié en mémoire')
}finally{await browser.close()}
