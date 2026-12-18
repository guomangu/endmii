import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {bucket,objects,unexpected} from './mock-s3.mjs'

const root=resolve(process.argv[2]||fileURLToPath(new URL('../',import.meta.url)))
const base='https://app.example.org/portable/',origin='https://demo.s3.eu-west-4.idrivee2.com'
const marker='GUUU_PRIVATE_CANARY_'
const fields={url:origin,region:'eu-west-4',username:'demo',password:marker+'password',
  accessKey:marker+'key',secretKey:marker+'secret'}
const phrase=marker+'phrase',name=marker+'audio.wav'
const trace=[],secrets=[marker,'X-Amz-Signature=','#link=s3.']
let phase='initialisation',signed=0
function clean(value){
  assert.ok(!secrets.some(secret=>value.includes(secret)))
}
function sound(){
  const wav=Buffer.alloc(44+8000*6,128)
  wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32)
  wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
  wav.write(marker+'payload',44)
  return wav
}
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
async function device(){
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(20000)
  await page.context().grantPermissions([])
  page.on('console',message=>trace.push(message.text()))
  page.on('pageerror',()=>unexpected.push('script'))
  await page.addInitScript(()=>{
    window.guuuDiagnostics=true
    window.audit={capture:0,notify:0,unsafe:0,qr:0,logs:[]}
    const log=console.info
    console.info=(...args)=>{audit.logs.push(JSON.stringify(args));log(...args)}
    navigator.mediaDevices.getUserMedia=async()=>{audit.capture++;throw new DOMException('Denied','NotAllowedError')}
    Notification.requestPermission=async()=>{audit.notify++;return 'denied'}
    window.BarcodeDetector=class {
      static async getSupportedFormats(){return ['qr_code']}
      async detect(){audit.qr++;throw new DOMException('Denied','NotAllowedError')}
    }
    const original=window.fetch
    window.fetch=(url,options)=>{
      const request=new Request(url,options)
      if(new URL(request.url).origin!==location.origin && request.cache!=='no-store') audit.unsafe++
      return original(request)
    }
  })
  await page.route('**/*',async route=>{
    try{
      const req=route.request(),url=new URL(req.url())
      if(req.url().startsWith(base)){
        const file=req.url().slice(base.length)||'index.html'
        assert.match(file,/^[a-z0-9-]+\.(js|css|html|webmanifest|png)$/)
        const contentType={js:'text/javascript',html:'text/html',css:'text/css',webmanifest:'application/manifest+json',png:'image/png'}[file.split('.').pop()]
        const body=await readFile(resolve(root,file))
        assert.ok(!body.includes(marker))
        return route.fulfill({contentType,body})
      }
      assert.equal(url.origin,origin)
      assert.ok(!req.headers().referer)
      if(url.searchParams.has('X-Amz-Signature')) signed++
      return bucket(route,origin,objects)
    }catch{unexpected.push('route');return route.abort()}
  })
  await page.goto(base)
  assert.ok(await page.evaluate(async()=> (await Promise.all(['microphone','camera','notifications'].map(
    async name=>(await navigator.permissions.query({name})).state))).every(state=>state==='denied')))
  return page
}
try{
  phase='connexion'
  const owner=await device()
  await owner.selectOption('#mode','create')
  for(const [id,value] of Object.entries(fields)) await owner.fill('#'+id,value)
  await owner.click('#connect')
  await owner.check('#ack')
  secrets.push(await owner.inputValue('#recovery-key'))
  await owner.click('#continue')
  await owner.waitForSelector('#drive')
  phase='audio'
  await owner.click('#import-toggle')
  const picker=owner.waitForEvent('filechooser')
  await owner.click('#upload-files')
  await (await picker).setFiles({name,mimeType:'audio/wav',buffer:sound()})
  await owner.click('.entry .open')
  await owner.waitForFunction(()=>document.querySelector('.guuu-viewer audio')?.currentTime>0)
  await owner.click('#viewer-close')
  phase='partage'
  await owner.click('#select-files')
  await owner.check('.select-entry')
  await owner.click('#share-selection')
  await owner.fill('#link-phrase',phrase)
  await owner.click('#link-create')
  await owner.waitForSelector('#link-qr')
  const link=await owner.inputValue('#link-url')
  assert.ok(link.includes('#link=s3.'))
  secrets.push(link)
  const png=await owner.locator('#link-qr').evaluate(canvas=>canvas.toDataURL().split(',')[1])
  await owner.click('#link-close')
  assert.ok(await owner.evaluate(()=>document.querySelector('#link-qr').width===1 && !document.querySelector('#link-url').value))
  phase='refus QR et collage'
  const guest=await device()
  await guest.click('#start-link')
  await guest.setInputFiles('#paste-link-scan',{name:'qr.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await guest.locator('#paste-preview').filter({hasText:'Collez le lien'}).waitFor()
  assert.equal(await guest.evaluate(()=>audit.qr),1)
  await guest.fill('#paste-link-url',link)
  await guest.locator('#paste-preview').filter({hasText:origin}).waitFor()
  guest.once('dialog',d=>d.accept())
  await guest.click('#paste-link-open')
  await guest.fill('#guest-phrase',marker+'wrong')
  await guest.click('#guest-open')
  await guest.locator('#guest-status').filter({hasText:'Phrase incorrecte'}).waitFor()
  clean(await guest.textContent('#guest-status'))
  assert.ok(!(await guest.inputValue('#guest-phrase')))
  await guest.fill('#guest-phrase',phrase)
  await guest.click('#guest-open')
  await guest.click('#guest-play')
  await guest.waitForFunction(()=>document.querySelector('.guuu-viewer audio')?.currentTime>0)
  await guest.click('#viewer-close')
  await guest.click('#guest-close')
  await owner.click('#lock')
  await owner.waitForSelector('#access')
  phase='confidentialité'
  assert.ok(await owner.evaluate(()=>audit.logs.some(line=>line.includes('GUUU · ouverture'))))
  assert.ok(signed>=2)
  for(const page of [owner,guest]){
    const result=await page.evaluate(async()=>({
      ...audit,cache:await caches.keys(),storage:JSON.stringify([localStorage,sessionStorage]),
      errors:[...document.querySelectorAll('[role=alert]')].map(node=>node.textContent),
      address:location.href
    }))
    assert.equal(result.capture+result.notify+result.unsafe,0)
    assert.equal(result.cache.length,0)
    clean(JSON.stringify(result))
  }
  clean(JSON.stringify(trace))
  assert.equal(unexpected.length,0)
  console.log('Confidentialité Chromium · connexion, lecture, QR refusé, collage, console et caches OK')
}catch{
  throw Error('Contrôle de confidentialité en échec · '+phase)
}finally{await browser.close()}
