import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'

const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
try {
  const page=await browser.newPage({serviceWorkers:'block'})
  const base='http://127.0.0.1/portable/'
  await page.route('**/*',route=>{
    const url=route.request().url()
    if(url===base) return route.fulfill({contentType:'text/html',body:'<!doctype html>'})
    for(const name of ['s3.js','native-journal.js']) if(url===base+name)
      return route.fulfill({contentType:'text/javascript',path:fileURLToPath(new URL('../'+name,import.meta.url))})
    return route.abort()
  })
  await page.goto(base)
  const result=await page.evaluate(async()=>{
    const {S3}=await import('./s3.js')
    const prefix='guuu-portable-v1/'+'a'.repeat(64)+'/'
    const s3=new S3({url:'https://demo.s3.example.invalid',region:'eu-test-1',username:'demo',
      accessKey:'test',secretKey:'test'},prefix)
    const item=(name,fields='')=>'<Contents><Key>'+prefix+'journal/'+name+'</Key>'+fields+'</Contents>'
    const tag='<ETag>&quot;A&amp;b-5&quot;</ETag>'
    let queue
    window.fetch=async()=>{
      const rows=queue.shift(),more=queue.length>0
      return new Response('<ListBucketResult><Prefix>'+prefix+'journal/</Prefix><KeyCount>'+rows.length+
        '</KeyCount><IsTruncated>'+more+'</IsTruncated>'+rows.join('')+
        (more?'<NextContinuationToken>next</NextContinuationToken>':'')+'</ListBucketResult>')
    }
    const valid=[[item('a',tag+'<Size>0</Size>')],[item('b')]]
    const visits=[],pages=[]
    queue=valid.slice()
    const keys=await s3.list('journal/')
    queue=valid.slice()
    const returned=await s3.list('journal/',(...args)=>visits.push(args),(...args)=>pages.push(args))
    let rejected=0
    for(const bad of [[[item('a',tag+tag)]],[[item('a','<ETag><x/></ETag>')]],
      [[item('a','<Size>1</Size><Size>2</Size>')]],[[item('a')],[item('a')]]]){
      queue=bad
      try { await s3.list('journal/',()=>{}) }
      catch(error) { if(!/Réponse S3 invalide|Inventaire instable/.test(error.message)) throw error; rejected++ }
    }
    return {visits,pages,keys,returned,rejected}
  })
  const tag='"A&b-5"'
  assert.deepEqual(result,{visits:[['journal/a',0,tag],['journal/b',undefined,null]],
    pages:[[1,['journal/a'],[0],[tag]],[2,['journal/b'],[undefined],[null]]],
    keys:['journal/a','journal/b'],returned:[],rejected:4})
} finally { await browser.close() }
