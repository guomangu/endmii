import assert from 'node:assert/strict'

// Called only for a verified owner with a compatible password manager.
export async function consent(page,action,host,inspect=()=>{}){
  const dialog=page.locator('#validated-consent')
  await dialog.waitFor()
  assert.ok((await page.innerText('#validated-account')).includes(new URL(host).hostname))
  assert.ok((await page.innerText('#validated-warning')).trim())
  assert.ok(!await page.isChecked('#validated-password'))
  assert.ok(await page.isDisabled('#validated-continue'))
  await inspect()
  if(action==='skip') await page.click('#validated-skip')
  else{
    await page.check('#validated-password')
    assert.ok(await page.isEnabled('#validated-continue'))
    await inspect()
    if(action==='escape') await page.keyboard.press('Escape')
    else{
      assert.equal(action,'accept')
      await page.click('#validated-continue')
    }
  }
  await dialog.waitFor({state:'hidden'})
  assert.ok(!await page.isChecked('#validated-password'))
  assert.equal(await page.textContent('#validated-account'),'')
}

export async function manualWeb(page,host){
  const available=await page.evaluate(async()=>{
    const app=document.querySelector('script[src$="app.js"]').src
    return (await import(app.replace(/app[.]js$/,'browser-password.js'))).browserPasswordAvailable()
  })
  if(available) await consent(page,'skip',host)
}
