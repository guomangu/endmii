import assert from 'node:assert/strict'

// Use the same controls as the user, including when a previous visit left a panel open.
export async function openSettings(page,category){
  const settings=page.locator('#account-tools')
  assert.equal(await settings.locator(':scope > summary').textContent(),'Paramètres')
  for(const panel of [settings,settings.locator('#category-'+category)]){
    if(!await panel.evaluate(el=>el.open)) await panel.locator(':scope > summary').click()
    assert.ok(await panel.evaluate(el=>el.open))
  }
}
