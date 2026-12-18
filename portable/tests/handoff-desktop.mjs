import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomId} from '../crypto.js'
import {directPairUrl} from '../link-origin.js'

test('Ouverture du bureau depuis un site validé, uniquement après consentement et copie',async t=>{
  const elements=new Map(),button={},launches=[],copies=[]
  function element(id){
    if(!elements.has(id)) elements.set(id,Object.assign(new EventTarget(),{close(){},reset(){}}))
    return elements.get(id)
  }
  const webBase='https://cloud.example.org/portable/'
  const location={origin:new URL(webBase).origin,set href(value){launches.push(value)}}
  let consent=false
  const clipboard={async writeText(value){copies.push(value)}}
  const document=Object.assign(new EventTarget(),{getElementById:element,querySelector:()=>button})
  for(const [key,value] of Object.entries({document,location,window:new EventTarget(),confirm:()=>consent,navigator:{clipboard}})){
    const saved=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,value})
    t.after(()=>{if(saved) Object.defineProperty(globalThis,key,saved);else delete globalThis[key]})
  }
  const {desktopAction,stopHandoff}=await import('../handoff.js')
  const id=randomId()
  const url=await directPairUrl(webBase,id,randomId(),{
    id,url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',accessKey:'AKIA1234567890123456',
    prefix:'guuu/v2/'+randomId()+'/',issued:Math.floor(Date.now()/1000)*1000,signatures:[randomId()]
  })
  const fragment=new URL(url).hash
  const show=base=>desktopAction('handoff-dialog',fragment,base)
  show('https://other.example.org/')
  assert.equal(button.hidden,true)
  desktopAction('handoff-dialog','#pair=bad',webBase)
  assert.equal(button.hidden,true)
  show(webBase)
  assert.equal(button.hidden,false)
  await button.onclick()
  assert.deepEqual(copies,[])
  consent=true
  await button.onclick()
  assert.deepEqual(copies,[url])
  assert.deepEqual(launches,['guuu://open'])
  clipboard.writeText=async()=>{throw Error()}
  await button.onclick()
  assert.equal(launches.length,1)
  clipboard.writeText=async()=>stopHandoff()
  element('pair-password').value=randomId()
  element('remember-pair').checked=element('auto-pair').checked=true
  await button.onclick()
  assert.equal(button.onclick,null)
  assert.equal(launches.length,1)
  assert.equal(element('pair-password').value,'')
  assert.equal(element('remember-pair').checked,false)
  assert.equal(element('auto-pair').checked,false)
})
