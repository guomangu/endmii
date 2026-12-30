import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {startProvider} from './s3-provider.mjs'

// Keep fetch, CORS, OPTIONS and response header exposure native to Chromium.
const bucket='docs.s3.example.invalid'
const source=createServer(async(req,res)=>{
  if(req.headers.host!==host || req.method!=='GET') return res.writeHead(403).end()
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src "+provider.baseUrl)
  if(req.url==='/') return res.writeHead(200,{'Content-Type':'text/html'}).end('<title>Test documentaire</title>')
  if(!/^\/(?:documents\/[a-z0-9-]+|s3|crypto|argon2|native-journal)\.js$/.test(req.url))
    return res.writeHead(404).end()
  try {
    const bytes=await readFile(new URL('../../portable'+req.url,import.meta.url))
    res.writeHead(200,{'Content-Type':'text/javascript'}).end(bytes)
  }catch{ res.writeHead(404).end() }
})
source.listen(0,'127.0.0.1')
await once(source,'listening')
const host='127.0.0.1:'+source.address().port
const origin='http://'+host
let provider,browser
try{
  provider=await startProvider(origin,{http:true})
  const {baseUrl,state,objects}=provider
  browser=await chromium.launch()
  const config={url:'https://'+bucket,username:'demo',region:'eu-west-1',accessKey:'TESTKEY',secretKey:'TESTSECRET'}
  const space=randomBytes(32).toString('hex')
  const prefix='guuu/v2/'+randomBytes(32).toString('hex')+'/'
  const raw=Array.from(randomBytes(32))
  let arrivals=0
  const gate=Promise.withResolvers()
  async function profile(){
    const page=await browser.newPage({serviceWorkers:'block'})
    await page.exposeFunction('arrive',async()=>{
      if(++arrivals===2) gate.resolve()
      await gate.promise
    })
    await page.goto(origin)
    await page.evaluate(async({config,prefix,space,raw,baseUrl})=>{
      // Redirect only the synthetic signed endpoint. No route interception,
      // preserving the browser's native OPTIONS and header filtering.
      const request=window.fetch.bind(window)
      window.fetch=(url,options)=>{
        const target=new URL(url)
        if(target.origin!==config.url) throw Error('Destination interdite')
        return request(baseUrl+target.pathname+target.search,options)
      }
      const {qualifyDocumentStore}=await import('/documents/s3-store.js')
      const {openDocuments}=await import('/documents/documents.js')
      const key=await crypto.subtle.importKey('raw',new Uint8Array(raw),'AES-GCM',false,['encrypt','decrypt'])
      window.connect=async()=>{
        const controller=new AbortController()
        const store=await qualifyDocumentStore({config,prefix,space,signal:controller.signal})
        window.session=controller
        return store
      }
      const store=await window.connect()
      window.docs=openDocuments({key,space,store:{
        simulated:store.simulated,qualified:store.qualified,
        get:(...args)=>store.get(...args),list:(...args)=>store.list(...args),
        async put(path,bytes,condition){
          if(path.endsWith('/head') && condition.match && window.race) await window.arrive()
          return store.put(path,bytes,condition)
        }
      }})
      window.encode=text=>new TextEncoder().encode(text)
      window.text=async(id,revision)=>new TextDecoder().decode(await docs.exportBytes(id,revision))
    },{config,prefix,space,raw,baseUrl})
    return page
  }
  const a=await profile(),b=await profile()
  assert.notEqual(a.context(),b.context())
  assert.ok(state.preflights>0)
  const initial=await a.evaluate(()=>docs.create({name:'confidentiel.txt',format:'txt',bytes:encode('texte privé initial')}))
  const {id}=initial
  assert.equal(await b.evaluate(()=>docs.list().then(items=>items[0].id)),id)
  assert.equal(await b.evaluate(id=>text(id),id),'texte privé initial')
  const timer=setTimeout(()=>gate.reject(Error('Concurrence absente')),10000)
  let results
  try{
    results=await Promise.all([a,b].map((p,i)=>p.evaluate(async({id,revision,i})=>{
      window.race=true
      try{return await docs.update(id,revision,{bytes:encode('branche privée '+i)})}
      finally{window.race=false}
    },{...initial,i})))
  }finally{clearTimeout(timer)}
  assert.equal(arrivals,2)
  assert.deepEqual(results.map(r=>r.status).sort(),['conflict','published'])
  const winner=results.find(r=>r.status==='published')
  const lost=results.find(r=>r.status==='conflict')
  assert.deepEqual(await a.evaluate(id=>docs.unpublished(id),id),[lost.revision])
  for(const [i,result] of results.entries()){
    assert.equal(await b.evaluate(({id,revision})=>text(id,revision),result),'branche privée '+i)
  }
  state.loseNextHead=true
  const next=await a.evaluate(({id,revision})=>docs.update(id,revision,{bytes:encode('réponse perdue')}),winner)
  assert.equal(state.loseNextHead,false)
  assert.equal(next.status,'published')
  assert.deepEqual(await b.evaluate(id=>docs.history(id),id),[next.revision,winner.revision,initial.revision])
  assert.equal(await b.evaluate(id=>text(id),id),'réponse perdue')
  for(const [path,{bytes}] of objects){
    assert.ok(path.includes(prefix+'documents/v1/'+space+'/'))
    for(const token of ['confidentiel.txt','texte privé','branche privée','réponse perdue','TESTSECRET'])
      assert.equal(Buffer.from(bytes).includes(token),false)
  }
  const count=objects.size
  await b.evaluate(()=>session.abort())
  await assert.rejects(b.evaluate(()=>docs.list()))
  assert.equal(objects.size,count)
  for(const failure of ['ignoreCreate','ignoreMatch','hideETag']){
    state[failure]=true
    try{await assert.rejects(a.evaluate(async()=>{await connect()}))}
    finally{state[failure]=false}
  }
  assert.equal(await b.evaluate(()=>connect().then(()=>true)),true)
  console.log('S3 documentaire',browser.version(),state.preflights,'prévols, conflit et réponse perdue OK')
}finally{
  await browser?.close()
  await provider?.close()
  source.close()
}
