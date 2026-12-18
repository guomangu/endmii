import {test} from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../engine.js'
import {S3} from '../s3.js'
import {randomId} from '../crypto.js'
import {openLink,LinkError} from '../links.js'
import {parseLink} from '../link-origin.js'

const config={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',
  accessKey:'AKIA1234567890123456',secretKey:randomId()}
const webBase='https://guuv.fr/portable/'

async function setup(t,version=1){
  const files=new Map(),calls=[],state={etag:'"etag"'}
  t.mock.method(S3.prototype,'list',async prefix=>[...files.keys()].filter(k=>k.startsWith(prefix)))
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{if(files.has(path)) throw Object.assign(Error(),{code:'exists'});files.set(path,bytes.slice())})
  t.mock.method(S3.prototype,'get',async path=>files.get(path)?.slice())
  const owner=await open(config,randomId(),{create:true,version})
  t.after(()=>owner.lock())
  await owner.mkdir('','Dossier privé')
  const ids=[owner.entries[0].id]
  t.mock.method(globalThis,'fetch',async(address,{method,headers,body})=>{
    const url=new URL(address)
    calls.push(method)
    assert.equal(url.origin,config.url)
    assert.ok(url.pathname.startsWith('/'+owner.reference+'shares/'))
    if(method==='PUT'){
      assert.equal(new Headers(headers).get('if-none-match'),'*')
      state.box=body
      state.path=url.pathname
      return new Response(null,{headers:state.etag?{etag:state.etag}:{}})
    }
    assert.equal(url.pathname,state.path)
    if(method==='GET'){
      assert.ok(url.searchParams.has('X-Amz-Signature'))
      return state.box?new Response(state.box):new Response(null,{status:404})
    }
    assert.equal(method,'DELETE')
    if(new Headers(headers).get('if-match')!==state.etag) return new Response(null,{status:412})
    state.box=null
    return new Response(null,{status:204})
  })
  return {owner,ids,state,calls}
}

for(const version of [1,2]) test('Partage S3 v'+version+' par défaut, confirmation avant contact, historique et révocation conditionnelle',async t=>{
  const {owner,ids,state,calls}=await setup(t,version)
  for(const ttl of [null,604801,0]) await assert.rejects(owner.shareLink(ids,{ttl}),LinkError)
  assert.deepEqual(calls,[])
  const phrase=randomId()
  const item={...await owner.shareLink(ids,{ttl:604800,phrase,webBase}),label:'Dossier'}
  assert.equal(item.direct,true)
  assert.equal(item.etag,state.etag)
  assert.ok(item.url.startsWith(webBase+'#link=s3.'))
  assert.ok(!Buffer.from(state.box).includes('Dossier privé'))
  await owner.saveLinks([item])
  assert.deepEqual(await owner.loadLinks(),[item])
  await assert.rejects(owner.updateLink(item),/actualisé/)
  const route={...parseLink(item.url),confirmed:true}
  const read=(password,changes)=>openLink(route.fragment,password,undefined,undefined,{...route,...changes})
  for(const changes of [{confirmed:false},{webBase:'https://guuv.fr/'},{origin:'https://other.example.org'}])
    await assert.rejects(read(phrase,changes),LinkError)
  await assert.rejects(read(''),{code:'phrase'})
  assert.deepEqual(calls,['PUT'])
  await assert.rejects(read(randomId()),{code:'phrase'})
  const guest=await read(phrase)
  assert.equal(guest.entries[0].name,'Dossier privé')
  t.after(()=>guest.lock())
  state.etag='"changed"'
  await assert.rejects(owner.revokeDirectLink(item),LinkError)
  assert.ok(state.box)
  assert.equal(guest.locked,false)
  state.etag=item.etag
  assert.equal(await owner.revokeDirectLink(item),true)
  assert.equal(guest.revoked,true)
  assert.equal(guest.signal.aborted,true)
  assert.deepEqual(guest.entries,[])
  await assert.rejects(read(phrase),LinkError)
  assert.deepEqual(calls,['PUT','GET','GET','DELETE','DELETE','GET'])
})

test('Sans ETag aucun DELETE, après échéance aucun GET',async t=>{
  const {owner,ids,state,calls}=await setup(t)
  state.etag=null
  const item=await owner.shareLink(ids,{ttl:60})
  assert.equal(item.etag,null)
  await assert.rejects(owner.revokeDirectLink(item),LinkError)
  const incoming={...parseLink(item.url),confirmed:true}
  t.mock.method(Date,'now',()=>item.expires)
  await assert.rejects(openLink(incoming.fragment,'',undefined,undefined,incoming),LinkError)
  assert.deepEqual(calls,['PUT'])
})

test('Aperçu figé sans secrets et nettoyage limité aux manifestes authentifiés expirés',async t=>{
  const {previewShare}=await import('../links.js')
  const {owner,ids,state,calls}=await setup(t)
  const preview=previewShare(owner.entries,ids)
  assert.equal(preview.rights,'read')
  assert.equal(preview.frozen,true)
  assert.equal(preview.folders.length,1)
  for(const options of [{rights:'write'},{sync:true},{frozen:false}]){
    await assert.rejects(owner.shareLink(ids,{ttl:60,...options}),/figée/)
  }
  const item={...await owner.shareLink(ids,{ttl:60,webBase}),label:'Dossier'}
  await owner.mkdir(ids[0],'Ajout ultérieur')
  const route={...parseLink(item.url),confirmed:true}
  const guest=await openLink(route.fragment,'',undefined,undefined,route)
  assert.deepEqual(guest.entries.map(e=>e.id),ids)
  guest.lock()
  const early={...item,expires:Date.now()-1}
  await owner.saveLinks([early])
  assert.deepEqual(await owner.cleanupExpiredShares([early]),{removed:[],failed:[item.id]})
  await owner.saveLinks([item])
  assert.deepEqual(await owner.cleanupExpiredShares([item]),{removed:[],failed:[]})
  assert.deepEqual(calls,['PUT','GET'])
  t.mock.method(Date,'now',()=>item.expires+1)
  state.etag='"new"'
  assert.deepEqual(await owner.cleanupExpiredShares([item]),{removed:[],failed:[item.id]})
  assert.ok(state.box)
  state.etag=item.etag
  assert.deepEqual(await owner.cleanupExpiredShares([item]),{removed:[item.id],failed:[]})
  assert.deepEqual(calls,['PUT','GET','DELETE','DELETE'])
  assert.equal(owner.entries.length,2)
})
