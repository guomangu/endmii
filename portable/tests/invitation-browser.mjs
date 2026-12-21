import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import assert from 'node:assert/strict'
import {createKeys,randomId,sha256} from '../crypto.js'
import {encodeInvitation,invitationEnvelope} from './legacy-invitation.mjs'
import {accountId} from '../engine.js'

const base='http://127.0.0.1:1420/portable/'
const url='https://demo.s3.eu-west-4.idrivee2.com', username='test'
const password=randomId(),phrase=randomId()
const scope='guuu-portable-v1/'+await accountId({url,username})+'/'
const {envelope}=await createKeys(password,scope)
const invitation=await encodeInvitation({
  role:'reader',url,region:'eu-west-4',inbox:null,
  space:{username,envelope:await invitationEnvelope(envelope,password,scope,phrase),fingerprint:await sha256(envelope)}
},phrase)
const buffer=Buffer.from(await invitation.arrayBuffer())
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
let stage='ouverture'
try {
  const page=await browser.newPage({viewport:{width:320,height:780},serviceWorkers:'block'})
  let unexpected=0
  page.on('pageerror',()=>unexpected++)
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(base) && route.request().method()==='GET') return route.continue()
    unexpected++
    return route.abort()
  })
  await page.goto(base)
  await page.locator('#join-controls summary').click()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const field=id=>page.locator('#join-'+id)
  async function check(origin,value,consent,pattern){
    stage=pattern.source
    await field('file').setInputFiles({name:'invitation.guuuinvite',mimeType:'application/octet-stream',buffer})
    await field('phrase').fill(value)
    await field('url').fill(origin)
    const accessKey=randomId(),secretKey=randomId()
    await field('accessKey').fill(accessKey)
    await field('secretKey').fill(secretKey)
    if(consent) await field('consent').check()
    await field('submit').click()
    await field('result').filter({hasText:pattern}).waitFor({timeout:15000})
    for(const id of ['phrase','accessKey','secretKey'])
      assert.ok(await field(id).evaluate(el=>el.value===''))
    assert.equal(await field('file').evaluate(el=>el.files.length),1)
    assert.equal(await field('consent').isChecked(),false)
    assert.equal(await page.locator('#drive').isVisible(),false)
    assert.equal(unexpected,0)
  }
  await check(url,phrase,false,/accord/)
  await check('https://other.invalid',phrase,true,/correspond pas/)
  await check(url,randomId(),true,/illisible/)
  stage='fermeture'
  await page.click('#join-controls summary')
  await page.waitForFunction(()=>!document.querySelector('#join-file').files.length)
  for(const id of ['file','phrase','accessKey','secretKey']) assert.ok(await field(id).evaluate(el=>el.value===''))
  console.log('Invitation hors réseau, contrôle du consentement, de l’origine et de la phrase OK')
} catch {
  throw Error('Échec du contrôle local des invitations · '+stage+' (détails sensibles masqués).')
} finally { await browser.close() }
