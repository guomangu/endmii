import {writeFile} from 'node:fs/promises'

function requireMask(ok){
  if(!ok) throw new Error('Masquage incomplet, capture refusée')
}

// A typed value need not appear in the value attribute or a text locator.
// Mark the actual node, never its index in a changing list of visible fields.
function checkFields(nodes,{attr,pattern,mark}){
  const secret=new RegExp(pattern,'i')
  for(const node of nodes){
    if(secret.test(node.value) || secret.test(node.placeholder) ||
      (node.value && (node.type==='password' || node.matches('#password,#local-password,#accessKey,#secretKey,#paste-link-url,[autocomplete=current-password],[autocomplete=new-password]')))){
      if(mark) node.setAttribute(attr,'')
      if(!node.hasAttribute(attr)) return false
    }
  }
  return true
}

// Glyphs can extend past a field's border. Clip all sensitive ink and paint
// two extra CSS pixels outside each rounded edge before Playwright adds its
// native highlights. Keep the margin even for fractional layout coordinates.
function prepareLayer({nodes,color}){
  const margin=2
  const expectedColor='rgb('+color.slice(1).match(/../g).map(pair=>parseInt(pair,16)).join(', ')+')'
  const host=document.createElement('div')
  const shadow=host.attachShadow({mode:'closed'})
  host.setAttribute('aria-hidden','true')
  host.style.cssText='all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;overflow:visible!important'
  const entries=nodes.map(node=>{
    const rect=node.getBoundingClientRect()
    const x=Math.floor(rect.left)-margin
    const y=Math.floor(rect.top)-margin
    const cover={x,y,width:Math.ceil(rect.right)+margin-x,height:Math.ceil(rect.bottom)+margin-y}
    const box=document.createElement('div')
    box.style.position='absolute'
    box.style.left=x+'px'
    box.style.top=y+'px'
    box.style.width=cover.width+'px'
    box.style.height=cover.height+'px'
    box.style.backgroundColor=color
    shadow.append(box)
    return {node,rect,cover,box}
  })
  if(entries.length) document.documentElement.append(host)
  function same(a,b){
    return ['x','y','width','height'].every(k=>Math.abs(a[k]-b[k])<0.02)
  }
  return {
    remove:()=>host.remove(),
    valid:()=>entries.every(({node,rect,cover,box})=>{
      if(!box.isConnected || !node.isConnected) return false
      const field=getComputedStyle(node)
      if(field.opacity!=='0' || field.clipPath!=='inset(50%)') return false
      if(!same(rect,node.getBoundingClientRect()) || !same(cover,box.getBoundingClientRect())) return false
      const paint=getComputedStyle(box)
      return getComputedStyle(host).opacity==='1' && paint.visibility==='visible' &&
        paint.opacity==='1' && paint.backgroundColor===expectedColor
    })
  }
}

// Invalidate the entire canvas, including ink outside Chromium's previous
// glyph damage bounds. Flush the empty surface and then the masked surface
// separately. visibility:hidden or display:none can blur a focused control.
async function repaintMaskedPage(){
  const root=document.documentElement
  const focus=document.activeElement
  const x=scrollX,y=scrollY
  const initial=getComputedStyle(root)
  const {opacity,clipPath,backgroundColor}=initial
  const blank=backgroundColor==='rgb(0, 0, 0)'?'rgb(255, 255, 255)':'rgb(0, 0, 0)'
  const style=document.createElement('style')
  const freeze=':root{transition:none!important}'
  const frames=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  const unchanged=()=>document.documentElement===root && document.activeElement===focus &&
    scrollX===x && scrollY===y
  try{
    style.textContent=freeze+':root{opacity:0!important;clip-path:inset(50%)!important;background:'+blank+'!important}'
    document.head.append(style)
    await frames()
    const hidden=getComputedStyle(root)
    if(!unchanged() || hidden.opacity!=='0' || hidden.clipPath!=='inset(50%)' ||
        hidden.backgroundColor!==blank) return false
    style.textContent=freeze
    await frames()
    const restored=getComputedStyle(root)
    return unchanged() && restored.opacity===opacity && restored.clipPath===clipPath &&
      restored.backgroundColor===backgroundColor
  }finally{
    style.remove()
  }
}

export async function captureScreen(page,options={}){
  const sensitive=/GUUU_PRIVATE_CANARY_|X-Amz-Signature=|#(?:link|access|pair|invite)=/i
  const fields=page.locator('input:visible, textarea:visible, select:visible')
  const markers=['GUUU_PRIVATE_CANARY_','X-Amz-Signature=','#link=','#access=','#pair=','#invite=']
  const attributes=['title','aria-label','alt','href','src','value','data-original-title']
    .flatMap(attr=>markers.map(value=>'['+attr+'*="'+value+'" i]:visible'))
  attributes.push('[data-private]:visible')
  const mask=[
    ...(options.mask??[]),page.getByText(sensitive),
    page.locator('#link-url:visible, #link-qr:visible, #handoff-url:visible, #handoff-qr:visible, #pair-code:visible, #recovery-key:visible, #recovery-reference:visible'),
    page.locator(attributes.join(', '))
  ]
  const attr='data-guuu-mask-'+crypto.randomUUID()
  const marked=page.locator('['+attr+']')
  const rule='['+attr+']{opacity:0!important;clip-path:inset(50%)!important;transition:none!important}'
  const {path,...settings}=options
  const color=settings.maskColor??'#FF00FF'
  requireMask(typeof color==='string' && /^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(color))
  settings.maskColor=color.length===4 ? color.replace(/[a-f0-9]/gi,'$&$&') : color
  if(!settings.type && path && /\.jpe?g$/i.test(path)) settings.type='jpeg'
  const style=await page.addStyleTag({content:rule})
  let layer
  async function verify(){
    requireMask(await fields.evaluateAll(checkFields,{attr,pattern:sensitive.source,mark:false}))
    for(const locator of mask)
      requireMask(await locator.evaluateAll((nodes,key)=>nodes.every(node=>node.hasAttribute(key)),attr))
    requireMask(await layer.evaluate(state=>state.valid()))
  }
  try{
    for(const locator of mask) await locator.evaluateAll((nodes,key)=>{
      for(const node of nodes) node.setAttribute(key,'')
    },attr)
    requireMask(await fields.evaluateAll(checkFields,{attr,pattern:sensitive.source,mark:true}))
    await page.evaluate(()=>document.fonts.ready.then(()=>undefined))
    // A single native mask locator covers all frozen targets in one pass.
    const nodes=await marked.elementHandles()
    try{
      layer=await page.evaluateHandle(prepareLayer,{nodes,color:settings.maskColor})
    }finally{
      await Promise.all(nodes.map(node=>node.dispose()))
    }
    requireMask(await page.evaluate(repaintMaskedPage))
    await verify()
    const image=await page.screenshot({...settings,mask:[marked],style:(settings.style||'')+'\n'+rule})
    await verify()
    if(path) await writeFile(path,image)
    return image
  }finally{
    try{
      if(!page.isClosed()) await layer?.evaluate(state=>state.remove())
      if(!page.isClosed()) await marked.evaluateAll((nodes,key)=>{
        for(const node of nodes) node.removeAttribute(key)
      },attr)
    }finally{
      await layer?.dispose()
      if(!page.isClosed()) await style.evaluate(node=>node.remove())
      await style.dispose()
    }
  }
}
