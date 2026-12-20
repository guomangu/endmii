// Keep the fixture layout intact. A typed value is not necessarily reflected
// in the value attribute, nor is it returned by a text locator.
export async function captureScreen(page,options){
  const sensitive=/GUUU_PRIVATE_CANARY_|X-Amz-Signature=|#(?:link|access|pair|invite)=/i
  const fields=page.locator('input:visible, textarea:visible, select:visible')
  const indexes=await fields.evaluateAll((nodes,pattern)=>{
    const secret=new RegExp(pattern,'i')
    return nodes.flatMap((node,i)=>secret.test(node.value)||secret.test(node.placeholder)||
      (node.value && (node.type==='password' || node.matches('#password,#local-password,#accessKey,#secretKey,#paste-link-url,[autocomplete=current-password],[autocomplete=new-password]')))?[i]:[])
  },sensitive.source)
  const markers=['GUUU_PRIVATE_CANARY_','X-Amz-Signature=','#link=','#access=','#pair=','#invite=']
  const attributes=['title','aria-label','alt','href','src','value','data-original-title']
    .flatMap(attr=>markers.map(value=>'['+attr+'*="'+value+'" i]:visible'))
  attributes.push('[data-private]:visible')
  const mask=[
    ...(options.mask??[]),page.getByText(sensitive),
    page.locator('#link-url:visible, #link-qr:visible, #handoff-url:visible, #handoff-qr:visible, #pair-code:visible, #recovery-key:visible, #recovery-reference:visible'),
    page.locator(attributes.join(', ')),
    ...indexes.map(index=>fields.nth(index))
  ]
  // Playwright's rectangles do not cover text overflowing its element.
  // Hide the painted content too, without changing layout or field values.
  const attr='data-guuu-mask-'+crypto.randomUUID()
  try{
    for(const locator of mask) await locator.evaluateAll((nodes,key)=>{
      for(const node of nodes) node.setAttribute(key,'')
    },attr)
    return await page.screenshot({...options,mask,
      style:(options?.style||'')+'\n['+attr+']{opacity:0!important;transition:none!important}'})
  }finally{
    if(!page.isClosed()) await page.locator('['+attr+']').evaluateAll((nodes,key)=>{
      for(const node of nodes) node.removeAttribute(key)
    },attr)
  }
}
