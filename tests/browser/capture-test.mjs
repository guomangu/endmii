import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {captureScreen} from './capture.mjs'

const browser=await chromium.launch()
const stress=process.argv.includes('--stress')
async function scenario(){
  const page=await browser.newPage({viewport:{width:480,height:320}})
  await page.setContent(`<style>body{font:16px monospace}div,input{display:block;width:360px;height:24px}#text{width:90px;white-space:nowrap}</style>
    <div id="public">Public</div><div id="text"></div><input><div id="pair"></div>
    <div title="GUUU_PRIVATE_CANARY_title"></div><div data-private></div><div id="handoff-qr"></div><input id="password" type="text">`)
  if(stress) await page.evaluate(()=>{
    // Exercise rasterization independently of the captured surface.
    const canvas=document.createElement('canvas')
    canvas.width=640
    canvas.height=480
    const ctx=canvas.getContext('2d')
    function paint(){
      for(let i=0;i<128;i++){
        ctx.fillStyle=i%2?'#102040':'#fedcba'
        ctx.fillRect(i*3,i*2,240,160)
      }
      ctx.getImageData(0,0,640,480)
      requestAnimationFrame(paint)
    }
    paint()
  })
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
    const png=await captureScreen(page,{animations:'disabled'})
    const result=await page.evaluate(async encoded=>{
      const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
      const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
      const canvas=document.createElement('canvas')
      canvas.width=image.width
      canvas.height=image.height
      const ctx=canvas.getContext('2d')
      ctx.drawImage(image,0,0)
      image.close()
      const targets=document.querySelectorAll('#text,input,#pair,[title],[data-private],#handoff-qr')
      for(const [index,element] of targets.entries()){
        const {x,y,width,height}=element.getBoundingClientRect()
        const {data}=ctx.getImageData(x,y,width,height)
        for(let i=0;i<data.length;i+=4)
          if(data[i]!==255 || data[i+1]!==0 || data[i+2]!==255 || data[i+3]!==255)
            return {index,pixel:i/4}
      }
      return targets.length
    },png.toString('base64'))
    assert.equal(result,7)
    return png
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
  await clean()
  await page.locator('[data-private]').evaluate(node=>node.style.setProperty('opacity','1','important'))
  // Fail before the screenshot API, without ever requesting a file.
  const original=page.screenshot
  let invoked=false
  page.screenshot=async()=>{invoked=true;throw Error('Capture inattendue')}
  try{
    await assert.rejects(captureScreen(page,{}),/Masquage incomplet|capture refusée/i)
    assert.equal(invoked,false)
  }finally{page.screenshot=original}
  assert.equal(await page.locator('[data-private]').evaluate(node=>node.style.getPropertyPriority('opacity')),'important')
  await clean()
  // An element inserted during paint must invalidate the in-memory result.
  // Never forward a path to the browser, including in the failure case.
  await page.locator('[data-private]').evaluate(node=>node.style.removeProperty('opacity'))
  let painted=false
  page.screenshot=async options=>{
    assert.ok(!Object.hasOwn(options,'path'))
    const bytes=await original.call(page,options)
    painted=true
    await page.evaluate(()=>{
      const late=document.createElement('input')
      late.value='#pair=late'
      document.body.append(late)
    })
    return bytes
  }
  try{
    await assert.rejects(captureScreen(page,{path:'invalid\0.png'}),/Masquage incomplet|capture refusée/i)
    assert.ok(painted)
  }finally{page.screenshot=original}
  await clean()
  await page.close()
  async function clean(){
    assert.equal(await page.locator('style').count(),styles)
    assert.equal(await page.locator('#text').evaluate(el=>getComputedStyle(el).opacity),'1')
    assert.ok(await page.evaluate(()=>Array.from(document.querySelectorAll('*')).every(node=>
      node.getAttributeNames().every(name=>!name.startsWith('data-guuu-mask-')))))
  }
}
try{
  const rounds=stress?3:1,parallel=stress?4:1
  for(let i=0;i<rounds;i++) await Promise.all(Array.from({length:parallel},scenario))
  console.log('Masquage Chromium vérifié en mémoire',rounds*parallel,'scénario(s)')
}finally{await browser.close()}
