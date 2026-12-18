import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,createHmac} from 'node:crypto'
import {createPairTransport,openPairTransport,createShareTicket,putShare,getShare,deleteShare} from '../direct-s3.js'

const config={url:'https://demo.s3.eu-west-1.amazonaws.com',username:'alice',
  region:'eu-west-1',accessKey:'demo',secretKey:'fakeSecret'}
const id='c'.repeat(64)
const prefix='guuu-portable-v1/'+'d'.repeat(64)+'/'
const bytes=new Uint8Array([0,5,9])
const mac=(key,value)=>createHmac('sha256',key).update(value).digest()
const hash=value=>createHash('sha256').update(value).digest('hex')

function verify(url,options,ttl=120){
  const {method,headers,body}=options
  assert.equal(options.credentials,'omit')
  assert.equal(options.redirect,'error')
  assert.equal(options.referrerPolicy,'no-referrer')
  assert.equal(options.cache,'no-store')
  const parsed=new URL(url)
  const q=parsed.searchParams
  const stamp=q.get('X-Amz-Date')
  const scope=stamp.slice(0,8)+'/eu-west-1/s3/aws4_request'
  const fields={host:parsed.host}
  if(method==='PUT'){
    assert.equal(body.size,16384)
    assert.equal(headers['if-none-match'],'*')
    Object.assign(fields,{'content-length':body.size,'if-none-match':'*'})
  }
  const names=Object.keys(fields).sort()
  assert.equal(q.get('X-Amz-Expires'),String(ttl))
  assert.equal(q.get('X-Amz-SignedHeaders'),names.join(';'))
  assert.equal(q.get('X-Amz-Credential'),'demo/'+scope)
  const signature=q.get('X-Amz-Signature')
  q.delete('X-Amz-Signature')
  q.sort()
  const canonical=[method,parsed.pathname,q.toString(),names.map(k=>k+':'+fields[k]+'\n').join(''),
    names.join(';'),'UNSIGNED-PAYLOAD'].join('\n')
  const key=scope.split('/').reduce(mac,'AWS4'+config.secretKey)
  assert.equal(signature,mac(key,['AWS4-HMAC-SHA256',stamp,scope,hash(canonical)].join('\n')).toString('hex'))
}

for(const root of [prefix,'guuu/v2/'+'b'.repeat(64)+'/']) test('Échange borné '+root,async t=>{
  const saved=new Map(),deleted=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const path=new URL(url).pathname
    const slot=path.split('/').pop()
    assert.equal(path,'/'+root+'pair/'+id+'/'+slot)
    if(options.method==='DELETE'){
      assert.equal(options.headers['if-match'],'"etag"')
      assert.match(options.headers.Authorization,/SignedHeaders=host;if-match;/)
      deleted.push(slot)
      return new Response(null,{status:204})
    }
    verify(url,options)
    if(options.method==='GET'){
      return saved.has(slot)?new Response(saved.get(slot)):new Response(null,{status:403})
    }
    if(saved.has(slot)) return new Response(null,{status:412})
    saved.set(slot,options.body)
    return new Response(null,{status:204,headers:slot==='offer'?{ETag:'"etag"'}:{}})
  })
  const sender=await createPairTransport(config,root,id)
  const ticket=structuredClone(sender.ticket)
  assert.equal(JSON.stringify(ticket).includes(config.secretKey),false)
  const offer=openPairTransport({...ticket,signatures:ticket.signatures.slice(0,1)})
  const receiver=openPairTransport(ticket)
  await assert.rejects(offer.get('offer'),{status:403})
  await assert.rejects(offer.put('answer',bytes))
  assert.equal(await sender.get('answer'),null)
  assert.equal(await sender.get('accept'),null)
  assert.equal(await receiver.get('deliver'),null)
  for(const slot of ['offer','answer','accept','deliver']){
    const [writer,reader]=['offer','deliver'].includes(slot)?[sender,receiver]:[receiver,sender]
    await assert.rejects(writer.get(slot))
    await assert.rejects(reader.put(slot,bytes))
    await writer.put(slot,bytes)
    await assert.rejects(writer.put(slot,bytes),{code:'exists'})
    assert.deepEqual(await reader.get(slot),bytes)
  }
  assert.deepEqual(await offer.get('offer'),bytes)
  assert.equal(await sender.cleanup(),1)
  assert.equal(await sender.cleanup(),0)
  assert.deepEqual(deleted,['offer'])
})

test('Chemins, expiration, taille, redirection et absence de fuite',async t=>{
  const sender=await createPairTransport(config,prefix,id)
  const {ticket,expires}=sender
  const calls=t.mock.method(globalThis,'fetch',async url=>{throw Error(url)})
  for(const change of [{id:'../x'},{prefix:prefix+'journal/'},{url:'http://bucket.example.org'},
    {url:'https://bucket.example.local'},{issued:ticket.issued+120000},{signatures:[]},{secretKey:'x'}])
    assert.throws(()=>openPairTransport({...ticket,...change}))
  await assert.rejects(sender.put('offer',new Uint8Array(16381)))
  await assert.rejects(sender.put('../account.key',bytes))
  await assert.rejects(sender.get('journal'))
  assert.equal(calls.mock.callCount(),0)
  await assert.rejects(sender.get('answer'),e=>!e.message.includes('https:') && !e.message.includes('Signature'))
  calls.mock.mockImplementation(async()=>new Response(new Uint8Array(16385)))
  await assert.rejects(sender.get('answer'))
  calls.mock.mockImplementation(async()=>new Response(null,{status:302,headers:{Location:config.url}}))
  await assert.rejects(sender.get('answer'),{status:302})
  t.mock.method(Date,'now',()=>expires)
  assert.throws(()=>openPairTransport(ticket),{code:'expired'})
  await assert.rejects(sender.get('answer'),{code:'expired'})
  assert.equal(calls.mock.callCount(),3)
})

test('Manifeste direct, signature GET et révocation conditionnelle après expiration',async t=>{
  const issued=Math.floor(Date.now()/1000)*1000,ttl=604800
  const path='/'+prefix+'shares/'+id+'/manifest'
  const ticket=await createShareTicket(config,prefix,id,issued,ttl)
  assert.ok(!JSON.stringify(ticket).includes(config.secretKey))
  let saved
  const calls=t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(new URL(url).pathname,path)
    assert.equal(options.redirect,'error')
    assert.equal(options.credentials,'omit')
    if(options.method==='PUT'){
      assert.equal(options.headers['if-none-match'],'*')
      assert.match(options.headers.Authorization,/SignedHeaders=host;if-none-match;/)
      assert.equal(options.headers['x-amz-content-sha256'],hash(bytes))
      if(saved) return new Response(null,{status:412})
      saved=options.body
      return new Response(null,{status:200,headers:{ETag:'"original"'}})
    }
    if(options.method==='GET'){
      verify(url,options,ttl)
      return new Response(saved)
    }
    assert.equal(options.method,'DELETE')
    assert.match(options.headers.Authorization,/SignedHeaders=host;if-match;/)
    return new Response(null,{status:options.headers['if-match']==='"original"'?204:412})
  })
  const etag=await putShare(config,ticket,bytes)
  assert.equal(etag,'"original"')
  await assert.rejects(putShare(config,ticket,bytes),{status:412})
  assert.deepEqual(await getShare(ticket),bytes)
  t.mock.method(Date,'now',()=>issued+ttl*1000)
  await assert.rejects(getShare(ticket),{code:'expired'})
  for(const unsafe of [null,'*','"a"\r\nX: bad','W/"weak"']) await assert.rejects(deleteShare(config,ticket,unsafe))
  await assert.rejects(deleteShare(config,ticket,'"different"'),{status:412})
  assert.equal(await deleteShare(config,ticket,etag),true)
  assert.equal(calls.mock.callCount(),5)
})

test('Manifeste direct v2, refus avant accès et absence de récupération implicite',async t=>{
  const issued=Math.floor(Date.now()/1000)*1000
  const ticket=await createShareTicket(config,'guuu/v2/'+'a'.repeat(64)+'/',id,issued,600)
  const calls=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:200}))
  for(const override of [{url:'https://demo.example.internal'},{prefix:prefix+'../'},{issued:issued+70000},{ttl:604801},{ttl:0},{id:'invalid'},{secretKey:'x'}])
    await assert.rejects(getShare({...ticket,...override}))
  await assert.rejects(putShare(config,ticket,new Uint8Array(4194305)))
  await assert.rejects(putShare(config,{...ticket,signature:'f'.repeat(64)},bytes))
  assert.equal(calls.mock.callCount(),0)
  assert.equal(await putShare(config,ticket,bytes),null)
  calls.mock.mockImplementation(async()=>new Response(null,{status:302,headers:{Location:config.url}}))
  await assert.rejects(getShare(ticket),{status:302})
  calls.mock.mockImplementation(async()=>new Response(bytes,{headers:{'content-length':'4194305'}}))
  await assert.rejects(getShare(ticket))
  assert.equal(calls.mock.callCount(),3)
})

test('AUTH-03 • hors formulaire un chemin de bucket ne devient jamais une destination',async t=>{
  const {normalize,S3}=await import('../s3.js')
  const network=t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  for(const url of [
    'https://s3.eu-west-1.amazonaws.com/demo',
    'https://s3.eu-west-4.idrivee2.com/demo/',
    'https://s3.eu-west-1.amazonaws.com/demo?token=GUUU_PRIVATE_CANARY_token',
    'https://demo.s3.eu-west-1.amazonaws.com/private#GUUU_PRIVATE_CANARY_fragment'
  ]){
    const raw={...config,url}
    for(const run of [()=>normalize(raw),()=>new S3(raw,prefix)]){
      assert.throws(run,error=>!error.message.includes(url) &&
        !error.message.includes('GUUU_PRIVATE_CANARY_') && !error.message.includes(config.secretKey))
    }
  }
  assert.equal(network.mock.callCount(),0)
})

test('AUTH-03 • origine v1, signature liée à l’hôte et redirection refusée',async t=>{
  const {normalize,S3}=await import('../s3.js')
  const {legacyId,identityV1}=await import('../vault-identity.js')
  const location='https://unapproved.invalid/GUUU_PRIVATE_CANARY_destination'
  const network=t.mock.method(globalThis,'fetch',async()=>new Response('GUUU_PRIVATE_CANARY_body',{
    status:307,headers:{Location:location}
  }))
  for(const [url,region] of [[config.url,'eu-west-1'],
    ['https://demo.s3.par-1.idrivee2.com','eu-west-4'],
    ['https://demo.s3.eu-west-4.idrivee2.com','eu-west-4']]){
    const raw={...config,url:url.toUpperCase()+'/',username:'  Cafe\u0301 ',region:''}
    const normalized=normalize(raw)
    assert.equal(normalized.url,url)
    assert.equal(normalized.region,region)
    const historical=hash(url+'\nCafé')
    assert.equal(await legacyId(normalized),historical)
    assert.equal(await legacyId(normalize({...raw,region:'custom',accessKey:'rotated'})),historical)
    const root=identityV1(historical).prefix
    const path='/'+root+'account.key'
    const before=network.mock.callCount()
    await assert.rejects(new S3(normalized,root).get('account.key',184),error=>
      error.status===307 && !error.message.includes('GUUU_PRIVATE_CANARY_') &&
      !error.message.includes(config.secretKey) && !error.message.includes(url))
    assert.equal(network.mock.callCount(),before+1)
    const [address,options]=network.mock.calls[before].arguments
    assert.equal(address,url+path)
    assert.equal(options.redirect,'error')
    assert.equal(options.credentials,'omit')
    assert.equal(options.referrerPolicy,'no-referrer')
    assert.ok(!JSON.stringify(options.headers).includes(config.secretKey))
    const stamp=options.headers['x-amz-date']
    const scope=stamp.slice(0,8)+'/'+region+'/s3/aws4_request'
    const signed='host;x-amz-content-sha256;x-amz-date'
    const canonical=['GET',path,'','host:'+new URL(url).host+'\nx-amz-content-sha256:'+hash('')+
      '\nx-amz-date:'+stamp+'\n',signed,hash('')].join('\n')
    const key=scope.split('/').reduce(mac,'AWS4'+config.secretKey)
    const signature=mac(key,['AWS4-HMAC-SHA256',stamp,scope,hash(canonical)].join('\n')).toString('hex')
    assert.equal(options.headers.Authorization,'AWS4-HMAC-SHA256 Credential=demo/'+scope+
      ', SignedHeaders='+signed+', Signature='+signature)
  }
})
