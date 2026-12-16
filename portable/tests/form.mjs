import assert from 'node:assert/strict'
import { chromium } from '../../tests/browser/node_modules/playwright/index.mjs'

const base = 'http://127.0.0.1:1420/portable/'
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1'] })
try {
  for (const [width, height] of [[320, 640], [390, 844], [1440, 900]]) {
    const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block' })
    let unexpected = 0
    page.on('pageerror', () => unexpected++)
    page.on('response', r => { if (!r.ok()) unexpected++ })
    await page.route('**/*', route => {
      const req = route.request()
      if (req.url().startsWith(base) && req.method() === 'GET'
        && ['document', 'stylesheet', 'script', 'image', 'font'].includes(req.resourceType())) {
        return route.continue()
      }
      unexpected++
      return route.abort()
    })
    await page.goto(base)
    const field = id => page.locator('#' + id)
    for (const id of ['login', 'mode', 'url', 'region', 'username', 'password', 'accessKey', 'secretKey', 'connect']) {
      assert.ok(await field(id).isVisible(), id)
    }
    for (const id of ['simple-access', 'remember-access']) assert.equal(await field(id).count(), 1)
    for (const id of ['password', 'accessKey', 'secretKey']) assert.equal(await field(id).getAttribute('type'), 'password')
    assert.equal(await field('mode').inputValue(), 'login')
    for (const mode of ['create', 'recover', 'login']) {
      await field('mode').selectOption(mode)
      assert.equal(await field('creation').isVisible(), mode === 'create')
      assert.equal(await field('remember-access').evaluate(el => el.hidden), mode === 'recover')
      assert.equal(await field('drive').isVisible(), false)
      assert.equal(await field('login').evaluate(form => form.checkValidity()), false)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width))
    }
    if (width === 390) assert.ok(await page.evaluate(async () => {
      const {createKeys, unlockKeys, randomId, seal, unseal} = await import("./crypto.js")
      const scope = randomId(), password = randomId()
      const {key, envelope} = await createKeys(password, scope)
      const restored = await unlockKeys(envelope, password, scope)
      const bytes = await seal(key, new Uint8Array([42]), scope)
      return (await unseal(restored, bytes, scope))[0] === 42
    }))
    assert.equal(unexpected, 0)
    await page.close()
    console.log('Formulaire OK', width)
  }
} finally {
  await browser.close()
}
