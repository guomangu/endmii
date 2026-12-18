import assert from 'node:assert/strict'

// Navigate through the visible destination before expanding the requested category.
export async function openSettings(page,category){
  const destination=page.locator(category==='shares'?'#nav-shares':'#nav-settings')
  if(await destination.getAttribute('aria-current')!=='page') await destination.click()
  assert.equal(await destination.getAttribute('aria-current'),'page')
  const settings=page.locator('#account-tools')
  assert.equal(await settings.locator(':scope > summary').textContent(),'Paramètres')
  assert.ok(await settings.evaluate(el=>el.open))
  const panel=settings.locator('#category-'+category)
  if(!await panel.evaluate(el=>el.open)) await panel.locator(':scope > summary').click()
  assert.ok(await panel.evaluate(el=>el.open))
}
