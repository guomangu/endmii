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
    const scripts=await page.evaluate(()=>performance.getEntriesByType('resource').filter(e=>e.startTime<performance.getEntriesByType('navigation')[0].loadEventStart).map(e=>new URL(e.name).pathname.split('/').pop()))
    for(const name of ['viewer.js','remux.js','vault-backup.js','vault-codec.js','zip-export.js']) assert.ok(!scripts.includes(name),name)
    for(const name of ['backup.js','archive.js','background.js','android-files.js']) assert.ok(scripts.includes(name),name)
    const field = id => page.locator('#' + id)
    for (const id of ['login', 'mode', 'url', 'region', 'username', 'password', 'accessKey', 'secretKey', 'connect']) {
      assert.ok(await field(id).isVisible(), id)
    }
    for (const id of ['simple-access', 'remember-access']) assert.equal(await field(id).count(), 1)
    for (const id of ['password', 'accessKey', 'secretKey']) assert.equal(await field(id).getAttribute('type'), 'password')
    assert.equal(await field('mode').inputValue(), 'login')
    assert.equal(await field('kit-access').evaluate(el => el.open), false)
    assert.equal(await field('quick-pass').isVisible(), false)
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
    if(width===320) await bucketProposals(page,()=>unexpected)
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
    assert.deepEqual(prefill, { submissions:0, cleared:true, match:true, focus:'accessKey' })
    assert.equal(page.url(),base)
    await checkDrive(page)
    assert.equal(unexpected, 0)
    await page.close()
    console.log('Formulaire OK', width)
  }
} finally {
  await browser.close()
}

async function bucketProposals(page,unexpected){
  const draft=()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('guuu.login.draft.v1')))
  const accept=page.locator('#use-bucket-host')
  const description=page.locator('#bucket-origin')
  const reset=()=>page.evaluate(async()=> (await import('./login-form.js')).resetLogin())
  const credentials=['accessKey','secretKey','password']
  async function fillSecrets(){
    for(const id of credentials) await page.fill('#'+id,'GUUU_PRIVATE_CANARY_'+id)
  }
  async function cleared(){
    for(const id of credentials) assert.ok(!(await page.inputValue('#'+id)),id)
    assert.equal(await page.getAttribute('#password','type'),'password')
  }
  const aws='https://s3.eu-west-1.amazonaws.com/photos-demo'
  const idrive='s3.par-1.idrivee2.com/photos-demo/'
  for(const [path,provider,url,region] of [
    [aws,'Amazon S3','https://photos-demo.s3.eu-west-1.amazonaws.com','eu-west-1'],
    [idrive,'IDrive e2','https://photos-demo.s3.par-1.idrivee2.com','eu-west-4']
  ]){
    await reset()
    await page.fill('#username','exemple')
    await page.fill('#url','https://old.s3.amazonaws.com')
    assert.ok(await draft())
    await page.fill('#url',path)
    await fillSecrets()
    assert.ok(await accept.isVisible())
    assert.equal(await accept.getAttribute('type'),'button')
    const text=await description.innerText()
    assert.ok([provider,url,region].every(value=>text.includes(value)))
    assert.ok(!text.includes('GUUU_PRIVATE_CANARY_'))
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    assert.ok(await draft()===null)
    assert.equal(await page.inputValue('#url'),path)
    await page.click('#connect')
    assert.match(await page.innerText('#error'),/acceptez l’adresse proposée/)
    await cleared()
    await page.click('#existing-vault > summary')
    await fillSecrets()
    await page.click('#discover-vaults')
    assert.match(await page.innerText('#vault-discovery'),/acceptez l’adresse proposée/)
    assert.ok(await draft()===null)
    await page.fill('#vault-reference','guuu/v2/'+'a'.repeat(64)+'/')
    await page.check('#remember-direct')
    await page.click('#toggle-password')
    await accept.click()
    assert.equal(await page.inputValue('#url'),url)
    assert.equal(await page.inputValue('#region'),region)
    assert.ok(await accept.isHidden())
    assert.ok(!await page.isChecked('#remember-direct'))
    assert.equal(await page.inputValue('#vault-reference'),'')
    assert.equal(await page.textContent('#vault-discovery'),'')
    await cleared()
    assert.deepEqual(await draft(),{url,region,username:'exemple'})
    await page.fill('#region','us-east-1')
    assert.equal((await draft()).region,'us-east-1')
    assert.equal(unexpected(),0)
  }
  await reset()
  await page.fill('#url',aws)
  // Simulate an autofill replacement without an input event between display and click.
  await page.locator('#url').evaluate((el,value)=>{el.value=value},idrive)
  await accept.click()
  assert.equal(await page.inputValue('#url'),idrive)
  assert.ok(await accept.isVisible())
  assert.match(await description.innerText(),/IDrive e2/)
  assert.ok(await draft()===null)
  await reset()
  assert.ok(await accept.isHidden())
  assert.equal(await description.textContent(),'')
  for(const invalid of [
    aws+'/extra',aws+'?query=1',aws+'#fragment',aws.replace('https:','http:'),
    aws.replace('.com/','.com.example.invalid/'),idrive.replace('.com/','.com.example.invalid/'),
    'https://s3.amazonaws.com/../photos-demo','https://s3.amazonaws.com/photos%2Ddemo'
  ]){
    await page.fill('#url',invalid)
    assert.ok(await accept.isHidden())
    assert.ok(await draft()===null)
  }
  await page.fill('#url','s3.par-1.idrivee2.com')
  await page.fill('#bucket','archives')
  assert.equal((await draft()).url,'https://archives.s3.par-1.idrivee2.com')
  await page.fill('#url','https://archives.s3.eu-west-1.amazonaws.com')
  assert.ok(await accept.isHidden())
  assert.ok(await page.isHidden('#bucket'))
  assert.equal((await draft()).url,'https://archives.s3.eu-west-1.amazonaws.com')
  assert.equal(unexpected(),0)
  await reset()
}

// Instrument only the disposable page. No test hooks in the distributed client.
async function checkDrive(page) {
  await page.route(base+'app.js',async route=>{
    const response=await route.fetch()
    const body=await response.text()+`
      const demoEntries=[
        {id:'folder',name:'Documents',parent:'',folder:true},
        {id:'nested',name:'Archives',parent:'folder',folder:true},
        {id:'text',name:'note.txt',type:'text/plain',parent:'nested'},
        {id:'pdf',name:'Contrat.pdf',type:'application/pdf',parent:'folder',favorite:true},
        {id:'excluded',name:'Hors sélection.mp4',type:'video/mp4',parent:''},
        {id:'image',name:'Photo.jpg',type:'image/jpeg',parent:''}
      ].map(e=>({modified:1,size:1024,tags:[],...e}))
      window.showDirectoryPicker=undefined
      const demo={entries:demoEntries,read:async()=>new Blob([new Uint8Array(1024)]),
        async *chunks(){yield new Uint8Array(1024)},id:'demo',label:'Exemple',access:'owner',profiles:[],lock(){},
        view:()=>({entries:demoEntries,playlists:[],history:[{id:'pdf',at:1000},{id:'text',at:2000}]})}
      accounts.set(demo.id,{session:demo,label:demo.label})
      activate(demo)
    `
    await route.fulfill({response,body})
  })
  await page.reload()
  const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.locator('#drive').waitFor()
  await fits()
  for(const [destination,label] of [['home','Historique'],['files','Documents']]){
    await page.click('#nav-'+destination)
    await page.locator('#sections').getByRole('button',{name:label,exact:true}).click()
    const first=page.locator('#entries .open').first()
    assert.match(await first.textContent(),/note.txt/)
    await page.selectOption('#sort','played-asc')
    assert.match(await first.textContent(),/Contrat.pdf/)
    await fits()
  }
  await page.getByRole('button',{name:'Mon Drive',exact:true}).first().click()
  await page.click('#import-toggle')
  await page.click('#mkdir')
  await page.locator('#folder-dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.click('#select-files')
  await page.getByLabel('Sélectionner Documents',{exact:true}).check()
  await page.locator('#entries .open').filter({hasText:'Documents'}).click()
  assert.equal(await page.textContent('#heading'),'Documents')
  await page.getByLabel('Sélectionner Archives',{exact:true}).check()
  await page.fill('#search','photo')
  await page.locator('#entries .open').filter({hasText:'Photo.jpg'}).waitFor()
  await page.locator('#select-all').check()
  assert.match(await page.textContent('#selection-count'),/^3 éléments sélectionnés.*2 hors/)
  await fits()
  await page.click('#playlist-selection')
  assert.match(await page.textContent('#playlist-file'),/^3 fichiers/)
  await page.click('#playlist-cancel')
  await page.click('#play-selection')
  await page.locator('.guuu-viewer pre').waitFor()
  assert.equal(await page.locator('.guuu-viewer .queue button').count(),3)
  await page.click('#viewer-close')
  await page.click('#clear-selection')
  assert.ok(await page.isDisabled('#play-selection'))
  await page.fill('#search','documents')
  await page.locator('#select-all').check()
  const pending=page.waitForEvent('download',{timeout:10000})
  await page.click('#export-files')
  const download=await pending
  assert.match(download.suggestedFilename(),/\.zip$/)
  assert.equal(await download.failure(),null)
  assert.ok(await page.isHidden('#selection'))
  await page.click('#nav-home')
  await page.locator('#sections button').filter({hasText:'Favoris'}).click()
  assert.equal(await page.inputValue('#search'),'')
  assert.equal(await page.locator('#entries .open').count(),1)
  assert.match(await page.textContent('#entries'),/Contrat.pdf/)
  await fits()
}
