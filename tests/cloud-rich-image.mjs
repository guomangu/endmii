import test from 'node:test'
import assert from 'node:assert/strict'
import {crc32,deflateSync} from 'node:zlib'
import {prepareImage,validateImage} from '../portable/documents/rich-image.js'

function number(n){
  const data=Buffer.alloc(4)
  data.writeUInt32BE(n)
  return data
}
function chunk(name,value=[]){
  const data=Buffer.concat([Buffer.from(name),Buffer.from(value)])
  return Buffer.concat([number(data.length-4),data,number(crc32(data))])
}
function png(width=1,height=1,extra=[]){
  const header=Buffer.concat([number(width),number(height),Buffer.from([8,6,0,0,0])])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),...extra,
    chunk('IDAT',deflateSync(Buffer.from([0,255,0,0,255]))),chunk('IEND')])
}
const clean=png()
const privatePNG=png(1,1,[chunk('tEXt','name\0secret')])
const image={width:1,height:1,data:clean.toString('base64')}
const file=(bytes,type='image/png')=>new Blob([bytes],{type})
function stub(t,key,value){
  const old=Object.getOwnPropertyDescriptor(globalThis,key)
  Object.defineProperty(globalThis,key,{configurable:true,value})
  t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key]})
}

test('PNG interne strict, dimensions, base64, CRC, taille et métadonnées',()=>{
  assert.equal(validateImage(image),undefined)
  const corrupt=Buffer.from(clean)
  corrupt[42]^=1
  for(const bytes of [privatePNG,corrupt,clean.subarray(0,-1),Buffer.concat([clean,clean]),
    png(1,1,[chunk('acTL',Buffer.alloc(8))]),Buffer.alloc(1024*1024+1)])
    assert.throws(()=>validateImage({...image,data:bytes.toString('base64')}))
  for(const change of [{width:2},{height:'1'},{data:image.data+'    '},{data:'data:image/png;base64,'+image.data}])
    assert.throws(()=>validateImage({...image,...change}))
})

test('Refus avant décodage des dimensions piégées, SVG, APNG, faux types et JPEG multiples',async t=>{
  let calls=0
  stub(t,'createImageBitmap',()=>{calls++})
  const jpeg=hex=>file(Buffer.from(hex,'hex'),'image/jpeg')
  const frame='ffc0000b080001000101011100'
  for(const source of [file(png(2049,1)),file(png(1500,1500)),file(png(0,1)),file(png(4294967295,1)),
    file(Buffer.alloc(2097153)),file('<svg/>'),file(clean,'image/jpeg'),file(clean,'image/svg+xml'),
    file(png(1,1,[chunk('acTL')])),file(png(1,1,[chunk('IHDR')])),
    jpeg('ffd8ffc0000b080001ffff01011100ffd9'),jpeg('ffd8'+frame+frame+'ffd9'),
    jpeg('ffd8'+frame+'ffda0008010100003f0000ffd9ffd8ffd9')])
    await assert.rejects(prepareImage(source))
  assert.equal(calls,0)
})

test('Réencodage sans métadonnées et libération après verrouillage',async t=>{
  let closed=0
  const canvas={getContext:()=>({drawImage(){}}),toBlob:done=>done(file(privatePNG))}
  stub(t,'document',{createElement:()=>canvas})
  stub(t,'createImageBitmap',async()=>({width:1,height:1,close(){closed++}}))
  assert.deepEqual(await prepareImage(file(privatePNG)),image)
  assert.equal(canvas.width,0)
  for(let step=3;step<=6;step++){
    let calls=0
    await assert.rejects(prepareImage(file(clean),()=>{if(++calls===step)throw Error('verrouillé')}),/verrouillé/)
    assert.equal(canvas.height,0)
  }
  assert.equal(closed,5)
})
