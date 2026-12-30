import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,createHmac} from 'node:crypto'
import {S3} from '../portable/s3.js'

const config = {url:'https://docs.s3.example.invalid',region:'eu-west-1',username:'lab',
  accessKey:'test',secretKey:'synthetic'}
const prefix = 'guuu/v2/'+'a'.repeat(64)+'/'
const root = 'documents/v1/'+'b'.repeat(64)+'/'
const doc = root+'c'.repeat(64)+'/'
const revision = 'd'.repeat(64)
const head = doc+'head', probe = root+'probes/'+revision
const block = doc+'blocks/'+revision+'/', manifest = doc+'revisions/'+revision
const data = new Uint8Array([1,2,3])
const create = {create:true}, match = {match:'"v1"'}

test('Document writes reject invalid scope, key, conditions and payload before fetch',async t=>{
  const fetch = t.mock.method(globalThis,'fetch',()=>assert.fail())
  const s3 = new S3(config,prefix)
  for (const key of ['account.key',root+'head',head+'/',head+'?x',doc+'../head',probe+'x',
    block+'00',block+'16',manifest+'/head',head.toUpperCase()])
    await assert.rejects(s3.putDocument(key,data,create))
  for (const condition of [undefined,null,{},false,{create:false},{...create,...match},
    {match:'*'},{match:'W/"v1"'},{match:'v1'},{match:'"x"\n'}, {...match,extra:true}])
    await assert.rejects(s3.putDocument(head,data,condition))
  for (const key of [block+'0',manifest]) await assert.rejects(s3.putDocument(key,data,match))
  for (const value of ['text',new Uint8Array(8*1024**2+1)])
    await assert.rejects(s3.putDocument(head,value,create))
  const other = new S3({...config,url:'https://other.s3.example.invalid'},prefix)
  await assert.rejects(other.putDocument(head,data,create))
  await assert.rejects(s3.putIfMatch(head,new Uint8Array(184),match.match))
  assert.equal(fetch.mock.callCount(),0)
})

test('SigV4 binds document path, bytes and exactly one precondition',async t=>{
  const calls = []
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls.push({url,...options})
    return new Response(null,{status:204,headers:{ETag:'"v2"'}})
  })
  const s3 = new S3(config,prefix)
  const hash = value=>createHash('sha256').update(value).digest('hex')
  const mac = (key,value)=>createHmac('sha256',key).update(value).digest()
  for (const [key,condition] of [[head,create],[head,match],[probe,create],[probe,match],
    [manifest,create],[block+'0',create],[block+'15',create]]) {
    assert.deepEqual(await s3.putDocument(key,data,condition),{etag:'"v2"'})
    const {url,method,headers,body,redirect,credentials} = calls.shift()
    const path = '/'+prefix+key
    assert.equal(url,config.url+path)
    assert.equal(method,'PUT')
    assert.equal(redirect,'error')
    assert.equal(credentials,'omit')
    assert.deepEqual(body,data)
    const date = headers['x-amz-date']
    const scope = [date.slice(0,8),config.region,'s3','aws4_request']
    const fields = {host:new URL(config.url).host,
      [condition.create?'if-none-match':'if-match']:condition.match ?? '*',
      'x-amz-content-sha256':hash(data),'x-amz-date':date}
    const names = Object.keys(fields).join(';')
    const canonical = ['PUT',path,'',...Object.entries(fields).map(([k,v])=>k+':'+v),'',names,hash(data)].join('\n')
    const signature = mac(scope.reduce(mac,'AWS4'+config.secretKey),
      ['AWS4-HMAC-SHA256',date,scope.join('/'),hash(canonical)].join('\n')).toString('hex')
    delete fields.host
    assert.deepEqual(headers,{...fields,Authorization:'AWS4-HMAC-SHA256 Credential=test/'+
      scope.join('/')+', SignedHeaders='+names+', Signature='+signature})
  }
})

test('Conditional failures and temporary outages are never retried',async t=>{
  const s3 = new S3(config,prefix)
  for (const status of [409,412,503]) {
    const fetch = t.mock.method(globalThis,'fetch',async()=>new Response(null,{status}))
    await assert.rejects(s3.putDocument(head,data,match),{status})
    assert.equal(fetch.mock.callCount(),1)
    fetch.mock.restore()
  }
})
