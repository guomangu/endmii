import assert from 'node:assert/strict'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {blockSigner,blockRequest} from '../s3.js'
import {parseReference} from '../vault-identity.js'

const root='guuu-portable-v1/'
const first=root+'a'.repeat(64)+'/',second=root+'b'.repeat(64)+'/'
assert.equal(parseReference(first).prefix,first)
for(const invalid of [first+'data/',first.toUpperCase(),first+'\n',first.slice(0,-1),null])
  assert.throws(()=>parseReference(invalid))

const modern='guuu/v2/'+'c'.repeat(64)+'/'
assert.equal(parseReference(modern).version,2)
const signer=await blockSigner({url:'https://demo.example.org',username:'alice',region:'eu-west-1',accessKey:'demo',secretKey:'SECRET'},modern,120)
assert.equal(blockRequest(signer.common,'a'.repeat(64),1).path,'/'+modern+'data/'+'a'.repeat(64)+'/1')
assert.match(await signer.sign('a'.repeat(64),1),/^[a-f0-9]{64}$/)
assert.throws(()=>blockRequest({...signer.common,account:modern+'../'},'a'.repeat(64),1))

const browser=await chromium.launch()
try {
  const page=await browser.newPage()
  await page.goto('http://127.0.0.1:1420/portable/README.md')
  const result=await page.evaluate(async({first,second,root})=>{
    const {discoverVaults}=await import('./s3.js')
    const config={url:'https://demo.example.org',region:'eu-west-1',accessKey:'demo',secretKey:'SECRET'}
    const calls=[]
    globalThis.fetch=async(url,options)=>{
      const {pathname,searchParams:q}=new URL(url)
      calls.push([options.method,pathname,q.get('prefix'),q.get('delimiter'),q.get('continuation-token')])
      if(q.get('prefix')==='guuu/v2/') return new Response('',{status:403})
      const more=!q.has('continuation-token')
      const prefixes=more?[first,root+'bad/']:[first,second]
      return new Response('<ListBucketResult><Prefix>'+root+'</Prefix><Delimiter>/</Delimiter>'+
        '<KeyCount>2</KeyCount><IsTruncated>'+more+'</IsTruncated>'+
        prefixes.map(p=>'<CommonPrefixes><Prefix>'+p+'</Prefix></CommonPrefixes>').join('')+
        (more?'<NextContinuationToken>test/+</NextContinuationToken>':'')+'</ListBucketResult>')
    }
    const found=await discoverVaults(config)
    globalThis.fetch=async url=>new URL(url).searchParams.get('prefix')===root ? new Response('',{status:403}) :
      new Response('<ListBucketResult><Prefix>guuu/v2/</Prefix><Delimiter>/</Delimiter><KeyCount>1</KeyCount>'+
        '<IsTruncated>false</IsTruncated><CommonPrefixes><Prefix>guuu/v2/'+'c'.repeat(64)+'/</Prefix></CommonPrefixes></ListBucketResult>')
    const v2=await discoverVaults(config)
    globalThis.fetch=async()=>new Response('',{status:403})
    const denied=await discoverVaults(config).then(()=>false,e=>e.status===403)
    return {found,calls,denied,v2}
  },{first,second,root})
  assert.deepEqual(result,{found:[first,second],calls:[['GET','/',root,'/',null],['GET','/',root,'/','test/+'],['GET','/','guuu/v2/','/',null]],denied:true,v2:[modern]})
} finally {await browser.close()}
