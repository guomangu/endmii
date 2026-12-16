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
    assert.deepEqual(await page.evaluate(async () => {
      const { thumbnailBytes, MAX_THUMB } = await import('./thumbs.js')
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 320
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#008080'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      const bytes = await thumbnailBytes(new File([png], 'test.png', { type: 'image/png' }))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
      const size = [bitmap.width, bitmap.height]
      bitmap.close()
      return [size, bytes[0], bytes[1], bytes.length <= MAX_THUMB,
        await thumbnailBytes(new File([png], 'test.gif', { type: 'image/gif' })),
        await thumbnailBytes(new File(['<svg/>'], 'test.svg', { type: 'image/svg+xml' }))]
    }), [[256, 128], 255, 216, true, null, null])
    assert.equal(await page.evaluate(async () => {
      const {streamType} = await import('./viewer.js')
      return MediaSource.isTypeSupported('video/webm; codecs="vp8,opus"') &&
        streamType({name:'film.webm'}) === 'video/webm' &&
        !streamType({name:'image.png'})
    }), true)
    const prefill = await page.evaluate(async () => {
      const { prefillProfile } = await import('./profiles.js')
      const get = id => document.getElementById(id)
      const secrets = ['quick-pass','quick-phrase','quick-confirm','password','accessKey','secretKey','recovery-key']
      for (const id of secrets) get(id).value = crypto.randomUUID()
      const choices = ['hint-direct','hint-quick'].map(get).filter(Boolean)
      for (const checkbox of choices) checkbox.checked = true
      let submissions = 0
      document.addEventListener('submit', event => { submissions++; event.preventDefault() }, true)
      const coords = {label:'Famille', url:'https://demo.s3.eu-west-4.idrivee2.com', region:'eu-west-4', username:'élève'}
      prefillProfile(coords)
      return {
        submissions, cleared:secrets.every(id => !get(id).value) && choices.every(checkbox => !checkbox.checked),
        match:['url','quick-url'].every(id => get(id).value === coords.url)
          && ['username','quick-user'].every(id => get(id).value === coords.username)
          && get('region').value === coords.region,
        focus:document.activeElement.id
      }
    })
    assert.deepEqual(prefill, { submissions:0, cleared:true, match:true, focus:'quick-pass' })
    assert.equal(page.url(),base)
    assert.equal(unexpected, 0)
    await page.close()
    console.log('Formulaire OK', width)
  }
} finally {
  await browser.close()
}
