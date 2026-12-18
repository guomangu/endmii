import {test} from 'node:test'
import assert from 'node:assert/strict'
import {encodeAccessFile,decodeAccessFile,inspectAccessLink,maxAccessBytes} from '../access-file.js'
import {pairTransport} from '../links.js'
import {directShareUrl} from '../link-origin.js'

const base='https://drive.example.org/portable/'
const id='a'.repeat(64),seed='b'.repeat(64),cap='c'.repeat(64)
const legacy='https://guuu.fr/s/#link='+[id,cap,seed,'0'].join('.')
const ticket={id,url:'https://demo.s3.example.org',accessKey:'demo',region:'eu-west-1',
  prefix:'guuu/v2/'+'d'.repeat(64)+'/',issued:1800000000000,ttl:3600,signature:'e'.repeat(64)}

test('Hors réseau, même accès direct, historique et remise unique',async t=>{
  let requests=0
  t.mock.method(globalThis,'fetch',async()=>{requests++;throw Error()})
  const direct=await directShareUrl(base,id,seed,ticket,'1')
  const access=await pairTransport.linkUrl('https://relay.example.org','access',id,cap,seed,undefined,base)
  const relay=await pairTransport.linkUrl('https://relay.example.org','link',id,cap,seed,'0',base)
  for(const url of [direct,legacy,access,relay]){
    const preview=await inspectAccessLink(url)
    assert.equal(preview.id,id)
    assert.equal(preview.expires,url===direct?ticket.issued+3600000:null)
    assert.equal(preview.storage,url===direct?ticket.url:null)
    const file=await encodeAccessFile(url)
    assert.ok(file.size<=maxAccessBytes)
    assert.ok(!(await file.text()).includes(preview.fragment))
    assert.equal(await decodeAccessFile(file),url)
  }
  assert.equal(requests,0)
})

test('Structure canonique et en-tête lié au fragment',async()=>{
  const text=await (await encodeAccessFile(legacy)).text()
  for(const [value,code] of [
    ['', 'size'],['x'.repeat(maxAccessBytes+1),'size'],['GUUUINV1','format'],
    ['GUUUARCHIVE','format'],['\ufeff'+text,'format'],[text+'\n','format'],
    [text.replaceAll('\n','\r\n'),'format'],[text.replace('\n1\n','\n2\n'),'version'],
    [text.replace('link','pair'),'intent'],[text.replace('link','access'),'integrity'],
    [text.replace(id,seed),'integrity'],[text.replace('guuu.fr','example.org'),'integrity'],
    [text.slice(0,-1),'integrity'],[new Uint8Array([255]),'format']
  ]) await assert.rejects(decodeAccessFile(new Blob([value])),{code})
})

test('Refus avant ouverture et diagnostics sans fragment',async()=>{
  const direct=await directShareUrl(base,id,seed,ticket,'0')
  for(const url of [legacy+'\n',legacy.replace('https','http'),legacy.replace('#','?'),
    direct.replace('/portable/','/s/'),legacy.replace('#link=','#pair=').slice(0,-2)]){
    await assert.rejects(encodeAccessFile(url),e=>['link','intent'].includes(e.code) && !e.message.includes(seed))
  }
})

test('QR et texte peuvent associer sans élargir le fichier v1',async t=>{
  const {directPairUrl}=await import('../link-origin.js')
  const {inspectIncoming,readQR}=await import('../access-file.js')
  const url=await directPairUrl(base,id,seed,{...ticket,signatures:[cap]})
  t.mock.method(globalThis,'fetch',()=>assert.fail('réseau'))
  let closed=0,width=1024,codes=[{rawValue:url}]
  globalThis.createImageBitmap=async()=>({width,height:2048,close(){closed++}})
  globalThis.BarcodeDetector=class{detect(){return codes}}
  t.after(()=>{delete globalThis.createImageBitmap;delete globalThis.BarcodeDetector})
  const file=new Blob(['qr'])
  assert.equal((await inspectIncoming(await readQR(file),ticket.issued)).kind,'pair')
  await assert.rejects(inspectIncoming(url,ticket.issued+120000))
  await assert.rejects(inspectIncoming(url.slice(0,-1)+'!',ticket.issued))
  await assert.rejects(encodeAccessFile(url),{code:'intent'})
  codes.push(codes[0])
  await assert.rejects(readQR(file))
  width=9000
  await assert.rejects(readQR(file))
  assert.equal(closed,3)
})
