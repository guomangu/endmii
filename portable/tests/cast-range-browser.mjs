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
    const {createCastCoordinator,createNativeCastAdapter}=await import('./cast.js')
    const {createCastReader}=await import('./cast-range.js')
    const log=[],blocks=[],size=8*1024**3
    let read
    window.guuuCastReader=(_,callback)=>{read=callback}
    const adapter=createNativeCastAdapter(async op=>{
      log.push(op)
      if(op==='start') return {state:'loading'}
    })
    const coord=createCastCoordinator({adapter})
    const readRange=createCastReader({async *chunks(_,i){
      blocks.push(i)
      yield new Uint8Array(4*1024**2).fill(i%256)
    }},{id:'media',size})
    await coord.startSession({receiver:{routes:[{routeId:'tv',protocol:'cast',expiresAt:Date.now()+60000}]},
      mediaId:'media',mediaDescriptor:{kind:'video',mime:'video/mp4',size,readRange},consentGiven:true})
    const bytes=Array.from(await read(5*1024**3-2,4))
    const cached=Array.from(await read(5*1024**3+128,1))
    await coord.stopSession()
    readRange.clear()
    return {log,blocks,bytes,cached,revoked:read===null}
  })
  assert.deepEqual(result,{log:['start','stop'],blocks:[1279,1280],bytes:[255,255,0,0],cached:[0],revoked:true})
}finally{await browser.close()}
