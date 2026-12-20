import assert from 'node:assert/strict'
import {launchFixture} from './launch-fixture.mjs'

const browser=await launchFixture()
try{
  const page=await browser.newPage()
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!=='https://cast.test') return route.abort()
    if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html>'})
    if(!['/cast.js','/cast-range.js'].includes(url.pathname)) return route.abort()
    return route.fulfill({path:new URL('..'+url.pathname,import.meta.url).pathname,contentType:'text/javascript'})
  })
  await page.goto('https://cast.test/')
  const result=await page.evaluate(async()=>{
    const {createCastReader}=await import('./cast-range.js')
    const blocks=[],size=8*1024**3,session=new AbortController()
    const readRange=createCastReader({signal:session.signal,async *chunks(_,i){
      blocks.push(i)
      yield new Uint8Array(4*1024**2).fill(i%256)
    }},{id:'media',size})
    const bytes=Array.from(await readRange(5*1024**3-2,4))
    const cached=Array.from(await readRange(5*1024**3+128,1))
    session.abort()
    const revoked=await readRange(0,1).then(()=>false,e=>e.name==='AbortError')
    readRange.clear()
    return {blocks,bytes,cached,revoked}
  })
  assert.deepEqual(result,{blocks:[1279,1280],bytes:[255,255,0,0],cached:[0],revoked:true})
}finally{await browser.close()}
