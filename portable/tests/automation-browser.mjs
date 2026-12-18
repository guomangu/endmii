import assert from 'node:assert/strict'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,storage,objects,unexpected} from './mock-s3.mjs'
import {openSettings} from './settings-helper.mjs'

const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
try{
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(15000)
  let gate,requests=0,reads=0
  page.on('pageerror',error=>unexpected.push(error.name))
  await page.route('**/*',async route=>{
    const req=route.request()
    if(req.url().startsWith(origin+'/')){
      requests++
      if(req.method()==='GET' && new URL(req.url()).pathname.includes('/data/')){
        reads++
        if(gate){
          const {entered,release}=gate
          entered.resolve()
          await release.promise
        }
      }
    }
    return storage(route)
  })
  await page.goto(base)
  // Programmatic preferences must not count as a manual choice.
  await page.evaluate(async()=>{
    const {tracks}=await import('./viewer.js')
    const panel=document.createElement('div')
    const video=document.createElement('video')
    video.addTextTrack('subtitles','Français','fr')
    video.addTextTrack('subtitles','English','en')
    window.choices=[]
    tracks(video,{subtitle:'fr'},panel,false,(...args)=>window.choices.push(args))
    panel.id='fixture-tracks'
    document.body.prepend(panel)
  })
  const select=page.locator('#fixture-tracks [data-track=subtitle]')
  assert.equal(await select.inputValue(),'0')
  await select.selectOption('1')
  await select.selectOption('-1')
  assert.deepEqual(await page.evaluate(()=>window.choices),[['subtitle','en'],['subtitle','off']])
  await page.locator('#fixture-tracks').evaluate(el=>el.remove())

  await page.selectOption('#mode','create')
  const fields={url:origin,region:'eu-west-4',username:'demo',accessKey:'example',secretKey:'example',password:'fictional-secret'}
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  await page.click('#continue')
  await page.click('#import-toggle')
  const chooser=page.waitForEvent('filechooser')
  await page.click('#upload-files')
  await (await chooser).setFiles(['alpha.txt','beta.txt'].map(name=>({name,mimeType:'text/plain',buffer:Buffer.from(name)})))
  for(const name of ['alpha.txt','beta.txt']) await page.locator('.entry').filter({hasText:name}).waitFor()
  await page.waitForFunction(()=>!document.querySelector('#transfer-list [data-state="running"]'))
  await openSettings(page,'advanced')
  await page.click('#audit-controls > summary')
  const saved=new Map([...objects].map(([key,data])=>[key,Buffer.from(data)]))
  const baseline=reads
  await page.click('#sample-start')
  await page.locator('#sample-result').filter({hasText:/Échantillon vérifié.*2 \/ 2/}).waitFor()
  assert.equal(reads-baseline,2)
  assert.deepEqual(objects,saved)

  for(const action of ['cancel','lock']){
    gate={entered:Promise.withResolvers(),release:Promise.withResolvers()}
    const before=reads
    try{
      const data=page.waitForRequest(req=>req.method()==='GET' && new URL(req.url()).pathname.includes('/data/'))
      await page.click('#sample-start')
      await data
      await gate.entered.promise
      assert.ok(await page.isDisabled('#sample-start'))
      assert.match(await page.innerText('#sample-status'),/1 \/ 2/)
      if(action==='cancel'){
        await page.click('#sample-stop')
        await page.locator('#sample-result').filter({hasText:'Contrôle interrompu'}).waitFor()
        assert.ok(await page.isEnabled('#sample-start'))
      }else{
        await page.click('#lock')
        await page.waitForSelector('#access')
        assert.ok(await page.isHidden('#transfers'))
      }
    }finally{
      gate.release.resolve()
      gate=null
    }
    const stopped=requests
    if(action==='lock') await page.evaluate(()=>window.dispatchEvent(new Event('online')))
    // Observe beyond the first one-second reconnect delay.
    await page.waitForTimeout(1250)
    assert.equal(requests,stopped)
    assert.equal(reads-before,1)
    assert.deepEqual(objects,saved)
  }
  assert.deepEqual(unexpected,[])
  console.log('Sous-titres, échantillon, annulation et verrouillage en cours de lecture S3 OK')
}finally{
  await browser.close()
}
