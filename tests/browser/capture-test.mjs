import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {captureScreen} from './capture.mjs'

const browser=await chromium.launch()
const stress=process.argv.includes('--stress')
async function scenario(){
  const page=await browser.newPage({viewport:{width:480,height:320},deviceScaleFactor:1})
  // Give the fixture its own opaque surface and fixed integer tracks. Keep
  // overflow visible so a leaking canary cannot be hidden by layout clipping.
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:480px;height:320px;background:#fff;color-scheme:only light}
    main{position:absolute;inset:0;box-sizing:border-box;padding:8px;background:#fff;
      display:grid;grid-template-columns:464px;grid-template-rows:repeat(8,32px);font:16px/24px monospace}
    main>*{appearance:none;box-sizing:border-box;border:0;padding:0;margin:0;width:360px;height:24px}
    #public{background:#00f}
    /* Paint ink on both sides of the safety margin, independent of font bearings. */
    #text,#pair,[title],[data-private],#handoff-qr{text-shadow:-1px 0 #000,-6px 0 #000}
    #text{width:90px;white-space:nowrap}
  </style><main>
    <div id="public"></div><div id="text"></div><input><div id="pair"></div>
    <div title="GUUU_PRIVATE_CANARY_title"></div><div data-private></div><div id="handoff-qr"></div><input id="password" type="text"></main>`)
  assert.ok(await page.evaluate(()=>document.compatMode==='CSS1Compat' &&
    document.documentElement.scrollWidth===480 && document.documentElement.scrollHeight===320))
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
  async function shot(value,changed=false,probes=false){
    const ready=await page.evaluate(async ({value,probes})=>{
      document.querySelector('#text').textContent='GUUU_PRIVATE_CANARY_'+value
      document.querySelector('input').value='#access='+value
      document.querySelector('#pair').textContent='#pair='+value
      document.querySelector('[title]').textContent=value
      document.querySelector('[data-private]').textContent=value
      document.querySelector('#handoff-qr').textContent=value
      document.querySelector('#password').value=value
      // Preserve the original glyph-only shots. For a separate repaint test
      // also paint one-pixel strips beyond the boxes, independent of fonts.
      const checks=[]
      if(probes){
        for(const [selector,x,y] of [['#pair',1,117],['[title]',1,152],['#handoff-qr',1,216],['#text',106,52]]){
          const field=document.querySelector(selector)
          field.style.position='relative'
          const ink=document.createElement('span')
          ink.style.cssText='position:absolute;top:0;width:1px;height:24px;background:#000'
          ink.style.left=(x-8)+'px'
          field.append(ink)
          checks.push({ink,x,y})
        }
      }
      await document.fonts.ready
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      // Check exposure without asking the browser for any unmasked bytes.
      return checks.every(({ink,x,y})=>document.elementFromPoint(x,y)===ink &&
        getComputedStyle(ink).backgroundColor==='rgb(0, 0, 0)')
    },{value,probes})
    assert.ok(ready,'Débordement témoin non exposé')
    const png=await captureScreen(page,{animations:'disabled'})
    const result=await page.evaluate(async ({encoded,changed})=>{
      const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
      const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
      const canvas=document.createElement('canvas')
      canvas.width=image.width
      canvas.height=image.height
      const ctx=canvas.getContext('2d')
      ctx.drawImage(image,0,0)
      image.close()
      const targets=document.querySelectorAll('#text,input,#pair,[title],[data-private],#handoff-qr')
      // The reference depends only on the fixture contract, never the rendered
      // DOM bounds or a previous screenshot. Return anonymous diagnostics only.
      if(canvas.width!==480 || canvas.height!==320) return ['dimensions']
      const failures=new Set()
      const mismatches=new Map()
      function record(region,x,y){
        let area=mismatches.get(region)
        if(!area){
          area={region,count:0,first:[x,y],minX:x,minY:y,maxX:x,maxY:y}
          mismatches.set(region,area)
        }
        area.count++
        area.minX=Math.min(area.minX,x)
        area.maxX=Math.max(area.maxX,x)
        area.minY=Math.min(area.minY,y)
        area.maxY=Math.max(area.maxY,y)
      }
      if(targets.length!==7) failures.add('count')
      for(const [index,element] of targets.entries()){
        const {x,y,width,height}=element.getBoundingClientRect()
        if(x!==8 || y!==40+index*32 || width!==(index===0?90:360) || height!==24)
          failures.add('geometry-'+index)
      }
      const {data}=ctx.getImageData(0,0,480,320)
      for(let y=0;y<320;y++){
        // Seven private boxes at (8,40+32*n), expanded by exactly 2 CSS px
        // on each side. Keep the public witness and overflow outside intact.
        const row=Math.floor((y-38)/32)
        const band=row>=0 && row<7 && (y-38)%32<28
        const right=row===0?100:370
        for(let x=0;x<480;x++){
          const witness=y>=8 && y<32 && x>=8 && x<368
          const masked=band && x>=6 && x<right
          const region=witness?'public':masked?(x<8?'left-margin-'+row:'mask-'+row):
            band && x<6?'left-overflow':band && x>=right?'right-overflow':'background'
          const rgb=witness?(changed?0x00ff00:0x0000ff):masked?0xff00ff:0xffffff
          const i=4*(480*y+x)
          if(data[i]!==rgb>>>16 || data[i+1]!==((rgb>>>8)&255) ||
              data[i+2]!== (rgb&255) || data[i+3]!==255) record(region,x,y)
        }
      }
      // Explicit regression probes for the left-edge coordinates seen in CI.
      for(const y of [117,152,216]){
        const i=4*(480*y+7)
        if(data[i]!==255 || data[i+1]!==0 || data[i+2]!==255 || data[i+3]!==255)
          failures.add('left-edge-7-'+y)
        const j=4*(480*y+1)
        if(data[j]!==255 || data[j+1]!==255 || data[j+2]!==255 || data[j+3]!==255)
          failures.add('left-overflow-1-'+y)
      }
      return [...failures,...mismatches.values()]
    },{encoded:png.toString('base64'),changed})
    assert.deepEqual(result,[])
  }
  const styles=await page.locator('style').count()
  await shot('AAAA')
  assert.ok(await page.locator('#text').evaluate(el=>el.scrollWidth>el.clientWidth))
  assert.equal(await page.locator('#text').evaluate(el=>getComputedStyle(el).opacity),'1')
  // The first two frames must match the same RGBA image exactly. The
  // third must differ at every public pixel and nowhere else.
  await shot('BBBB')
  await page.locator('#public').evaluate(el=>el.style.backgroundColor='#0f0')
  await shot('BBBB',true)
  await shot('AAAA',true,true)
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
    assert.equal(await page.locator('[data-private]').evaluate(node=>node.style.getPropertyPriority('opacity')),'important')
    await page.locator('[data-private]').evaluate(node=>{
      node.style.removeProperty('opacity')
      node.style.setProperty('clip-path','none','important')
    })
    await assert.rejects(captureScreen(page,{}),/Masquage incomplet/)
    await page.locator('[data-private]').evaluate(node=>node.style.removeProperty('clip-path'))
    await assert.rejects(captureScreen(page,{maskColor:'#ff00ff80'}),/Masquage incomplet/)
    assert.equal(invoked,false)
  }finally{page.screenshot=original}
  assert.equal(await page.locator('[data-private]').evaluate(node=>node.style.getPropertyPriority('clip-path')),'')
  await clean()
  // An element inserted during paint must invalidate the in-memory result.
  // Never forward a path to the browser, including in the failure case.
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
