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
  return page.screenshot({...options,mask:[
    ...(options.mask??[]),page.getByText(sensitive),
    page.locator('#link-url:visible, #link-qr:visible, #handoff-url:visible, #handoff-qr:visible, #pair-code:visible, #recovery-key:visible, #recovery-reference:visible'),
    page.locator(attributes.join(', ')),
    ...indexes.map(index=>fields.nth(index))
  ]})
}
