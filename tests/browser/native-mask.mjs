import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {captureScreen} from './capture.mjs'

export async function checkNativeMask(){
  const browser=await chromium.launch()
  try{
    const page=await browser.newPage({offline:true,viewport:{width:480,height:600}})
    const requests=[]
    page.on('request',r=>requests.push(r.url()))
    await page.setContent(`<!doctype html><style>
      body{display:grid;gap:5px;padding:4px;margin:0;background:white}
      input,div{display:block;width:400px;height:28px;box-sizing:border-box;
        border:0;border-radius:0;padding:0;background:#bedafe;color:black;font:14px monospace}
      </style>
      <div id="existing">Explicit</div><div id="text">GUUU_PRIVATE_CANARY_text</div>
      <div id="handoff-qr"></div><div id="private" data-private></div>
      <input id="username"><input id="canary"><input id="hint" placeholder="GUUU_PRIVATE_CANARY_hint">
      <input id="secret" type="password"><input id="empty" type="password"><input id="signed">
      <input id="password"><input id="local-password"><input id="accessKey">
      <input id="secretKey"><input id="paste-link-url">
      <input id="current" autocomplete="current-password"><input id="new" autocomplete="new-password">
      <input id="search">`)
    const revealed=['password','local-password','accessKey','secretKey','paste-link-url','current','new']
    const always=['existing','text','handoff-qr','private','canary','hint','secret','signed']
    await page.evaluate(ids=>{
      for(const id of ids)document.getElementById(id).value='synthetic'
      document.querySelector('#username').value='Exemple'
      document.querySelector('#search').value='Ordinaire'
      document.querySelector('#signed').value='?X-Amz-Signature=synthetic'
      document.querySelector('#canary').value='GUUU_PRIVATE_CANARY_fixture'
      const raf=window.requestAnimationFrame.bind(window)
      const target=document.querySelector('#existing')
      target.tabIndex=-1
      target.style.outline='none'
      target.focus()
      window.framesSeen=[]
      window.requestAnimationFrame=callback=>raf(time=>{
        window.framesSeen.push([getComputedStyle(document.documentElement).opacity,document.activeElement===target])
        callback(time)
      })
    },[...revealed,'secret'])
    const screenshot=page.screenshot.bind(page),addStyle=page.addStyleTag.bind(page)
    let disposed=0,shots=0,expected
    page.addStyleTag=async options=>{
      const style=await addStyle(options)
      const dispose=style.dispose.bind(style)
      style.dispose=async()=>{await dispose();disposed++}
      return style
    }
    page.screenshot=async options=>{
      shots++
      assert.equal(options.path,undefined)
      assert.deepEqual(await page.evaluate(()=>window.framesSeen),[
        ['0',true],['0',true],['1',true],['1',true]
      ])
      assert.equal(options.mask.length,1)
      const marked=await options.mask[0].evaluateAll(nodes=>nodes.map(node=>node.id))
      assert.deepEqual(marked,expected)
      const attr=await page.locator('#existing').evaluate(el=>el.getAttributeNames().find(n=>n.startsWith('data-guuu-mask-')))
      assert.match(attr,/^data-guuu-mask-[a-f0-9-]+$/)
      const rule='['+attr+']{opacity:0!important;clip-path:inset(50%)!important;transition:none!important}'
      assert(options.style.includes(rule))
      assert((await page.locator('style').allTextContents()).includes(rule))
      assert(await page.evaluate(({attr,expected})=>Array.from(document.querySelectorAll('body > *')).every(el=>{
        const hidden=expected.includes(el.id)
        return el.hasAttribute(attr)===hidden && getComputedStyle(el).opacity===(hidden?'0':'1')
      }),{attr,expected}))
      return screenshot(options)
    }
    for(const filled of [true,false]){
      expected=filled?[...always,...revealed]:always
      await page.evaluate(({filled,revealed})=>{
        if(!filled)for(const id of revealed)document.getElementById(id).value=''
        window.framesSeen=[]
      },{filled,revealed})
      const png=await captureScreen(page,{mask:[page.locator('#existing')],animations:'disabled',
        ...(filled?{}:{maskColor:'#2871a5'})})
      const pixels=await page.evaluate(async encoded=>{
        const image=await createImageBitmap(new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:'image/png'}))
        const canvas=document.createElement('canvas')
        canvas.width=image.width
        canvas.height=image.height
        const ctx=canvas.getContext('2d')
        ctx.drawImage(image,0,0)
        image.close()
        const at=(x,y)=>[...ctx.getImageData(x,y,1,1).data]
        return Array.from(document.querySelectorAll('body > *'),el=>{
          const {left,right,top,bottom}=el.getBoundingClientRect()
          // The fifth pixel in each gap must stay white even between two masks.
          const rim=[1,2].flatMap(d=>[
            at(left-d,top+14),at(right+d-1,top+14),
            at(left+20,top-d),at(left+20,bottom+d-1),
            at(left-d,top-d),at(right+d-1,bottom+d-1)
          ])
          return [el.id,at(right-10,top+14),rim,at(left-3,top+14),at(left+20,top-3)]
        })
      },png.toString('base64'))
      assert.equal(pixels.length,18)
      const mask=filled?[255,0,255,255]:[40,113,165,255]
      const white=[255,255,255,255]
      for(const [id,rgba,rim,...outside] of pixels){
        const hidden=expected.includes(id)
        assert.deepEqual(rgba,hidden?mask:[190,218,254,255],id)
        for(const pixel of rim)assert.deepEqual(pixel,hidden?mask:white,id+' marge')
        for(const pixel of outside)assert.deepEqual(pixel,white,id+' extérieur')
      }
      assert.equal(await page.locator('style').count(),1)
      assert.equal(await page.locator('html > div').count(),0)
      assert(await page.evaluate(()=>Array.from(document.querySelectorAll('*')).every(el=>
        el.getAttributeNames().every(key=>!key.startsWith('data-guuu-mask-')))))
      assert.equal(disposed,shots)
    }
    // An inline override must block the image request even when all field masks work.
    await page.evaluate(()=>document.documentElement.style.setProperty('opacity','1','important'))
    await assert.rejects(captureScreen(page),/Masquage incomplet/)
    assert.equal(shots,2)
    assert.equal(disposed,3)
    assert.equal(await page.locator('style').count(),1)
    assert.equal(await page.locator('html > div').count(),0)
    assert.equal(await page.evaluate(()=>document.activeElement.id),'existing')
    assert.deepEqual(requests,[])
  }finally{await browser.close()}
}
