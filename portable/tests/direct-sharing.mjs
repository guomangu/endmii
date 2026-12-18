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
  const password=randomId()
  const owner=await open(config,password,{create:true,version})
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
      if(new Headers(headers).has('authorization')){
        if(state.denied) return new Response(null,{status:403})
        return state.box?new Response(state.box,{headers:state.etag?{etag:state.etag}:{}}):new Response(null,{status:404})
      }
      assert.ok(url.searchParams.has('X-Amz-Signature'))
      return state.box?new Response(state.box):new Response(null,{status:404})
    }
    assert.equal(method,'DELETE')
    if(new Headers(headers).get('if-match')!==state.etag) return new Response(null,{status:412})
    state.box=null
    return new Response(null,{status:204})
  })
  return {owner,ids,state,calls,password}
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
  assert.deepEqual(calls,['PUT','GET','GET','DELETE','DELETE','GET','GET'])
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
  assert.deepEqual(calls,['PUT','GET','DELETE','DELETE','GET'])
  assert.equal(owner.entries.length,2)
})

test('Un dossier modifié entre aperçu et envoi exige une nouvelle confirmation',async t=>{
  const {owner,ids,calls}=await setup(t)
  const expectedRevision=owner.shareRevision
  await owner.mkdir(ids[0],'Après aperçu')
  await assert.rejects(owner.shareLink(ids,{ttl:60,webBase,expectedRevision}),/sélection/)
  assert.deepEqual(calls,[])
  const revision=owner.shareRevision
  await owner.shareLink(ids,{ttl:60,webBase,expectedRevision:revision})
  assert.deepEqual(calls,['PUT'])
})

test('Un changement de liste invalide son aperçu et conserve son ordre après confirmation',async t=>{
  const {owner,calls}=await setup(t,2)
  await owner.upload('',['a','z'].map(name=>new File(['test'],name+'.mp3',{type:'audio/mpeg'})))
  const ids=['z.mp3','a.mp3'].map(name=>owner.entries.find(entry=>entry.name===name).id)
  await owner.playlist('Ordre',ids[0],true)
  const expectedRevision=owner.shareRevision
  await owner.playlist('Ordre',ids[1],true)
  await assert.rejects(owner.shareLink(ids.slice(0,1),{ttl:60,webBase,expectedRevision}),/sélection/)
  assert.deepEqual(calls,[])
  const ordered=owner.playlists[0].ids
  assert.deepEqual(ordered,ids)
  const revision=owner.shareRevision
  await owner.favorite(ids[0],true)
  assert.equal(owner.shareRevision,revision)
  const item=await owner.shareLink(ordered,{ttl:60,webBase,expectedRevision:revision})
  const route={...parseLink(item.url),confirmed:true}
  const guest=await openLink(route.fragment,'',undefined,undefined,route)
  t.after(()=>guest.lock())
  assert.deepEqual(guest.entries.filter(e=>!e.folder).map(e=>e.id),ordered)
})

test('Une modification distante détectée à la relecture interdit la publication',async t=>{
  const {owner,ids,calls,password}=await setup(t)
  const expectedRevision=owner.shareRevision
  const other=await open(config,password)
  t.after(()=>other.lock())
  await other.mkdir(ids[0],'Ajout distant')
  assert.equal(owner.shareRevision,expectedRevision)
  await assert.rejects(owner.shareLink(ids,{ttl:60,webBase,expectedRevision}),/sélection/)
  assert.notEqual(owner.shareRevision,expectedRevision)
  assert.deepEqual(calls,[])
})

test('Grand partage · limites, racines dédupliquées et lots indépendants',async()=>{
  const {previewShare}=await import('../links.js')
  const file=(char,gib)=>({id:char.repeat(64),parent:'',name:char+'.mp4',size:gib*1024**3,type:'video/mp4',modified:123})
  const a=file('a',100),b=file('b',180),c=file('c',184)
  const folder={id:'d'.repeat(64),name:'Films',parent:'',folder:true}
  a.parent=folder.id
  const entries=[folder,a,b,c]
  const scope=previewShare(entries,[a.id,folder.id,a.id])
  assert.equal(scope.depth,2)
  assert.deepEqual(scope.roots,[folder.id])
  assert.equal(scope.bytes,a.size)
  assert.throws(()=>previewShare(entries,[a.id,b.id,c.id]),/fractionné/)
  assert.throws(()=>previewShare(entries,[folder.id,a.id,b.id]),error=>{
    assert.equal(error.code,'batches')
    assert.deepEqual(error.batches.map(batch=>batch.ids),[[folder.id],[b.id]])
    for(const batch of error.batches) assert.equal(previewShare(entries,batch.ids).bytes,batch.bytes)
    return true
  })
})

test('Aperçu sans publication · limites d’arbre et volumes synthétiques',async t=>{
  const {previewShare}=await import('../links.js')
  let requests=0
  t.mock.method(globalThis,'fetch',()=>{requests++;throw Error()})
  const folder=i=>({id:i.toString(16).padStart(64,'0'),parent:'',name:'Été',modified:1,folder:true})
  const roots=Array.from({length:10001},(_,i)=>folder(i+1))
  const ids=items=>items.map(item=>item.id)
  for(const n of [9999,10000]){
    const scope=previewShare(roots,ids(roots.slice(0,n)))
    assert.equal(scope.folders.length,n)
    assert.equal(scope.bytes,0)
  }
  assert.throws(()=>previewShare(roots,ids(roots)),error=>{
    assert.equal(error.code,'batches')
    assert.deepEqual(error.batches.flatMap(b=>b.ids),ids(roots))
    return true
  })
  const chain=roots.slice(0,65).map((row,i)=>({...row,name:'A',parent:i?roots[i-1].id:''}))
  for(const n of [63,64]) assert.equal(previewShare(chain.slice(0,n),[chain[0].id]).depth,n)
  assert.throws(()=>previewShare(chain,[chain[0].id]),/64 niveaux/)
  const files=roots.slice(0,50).map(row=>({...row,folder:false,type:'video/mp4',name:'Été.mp4',size:100_000_000_000}))
  for(const n of [10,50]){
    const group=files.slice(0,n)
    assert.throws(()=>previewShare(group,ids(group)),error=>{
      assert.equal(error.code,'batches')
      assert.deepEqual(error.batches.flatMap(b=>b.ids),ids(group))
      assert.equal(error.batches.reduce((total,b)=>total+b.bytes,0),n*100_000_000_000)
      return true
    })
  }
  for(const gib of [184,200]) assert.throws(()=>previewShare([{...files[0],size:gib*1024**3}],[files[0].id]),/fractionné/)
  assert.equal(requests,0)
})

test('Relecture propriétaire · ETag masqué, autre version et retrait incertain',async t=>{
  const {owner,ids,state,calls}=await setup(t)
  state.etag=null
  const item=await owner.shareLink(ids,{ttl:60})
  await assert.rejects(owner.verifyDirectLink(item),{code:'etag'})
  state.etag='"exposed"'
  state.box[0]^=1
  await assert.rejects(owner.verifyDirectLink(item),{code:'conflict'})
  assert.ok(!calls.includes('DELETE'))
  state.box[0]^=1
  const proof=await owner.verifyDirectLink(item)
  assert.equal(proof.etag,state.etag)
  state.denied=true
  await assert.rejects(owner.revokeDirectLink({...item,...proof}))
  await assert.rejects(owner.verifyDirectLink(item))
  state.denied=false
  assert.deepEqual(await owner.verifyDirectLink(item),{revoked:true})
  assert.equal(calls.filter(method=>method==='DELETE').length,1)
})

test('L01–L04, L12 · code sans site, changement du domaine et révocation sur le seul stockage autorisé',async t=>{
  const {owner,ids,calls}=await setup(t,2)
  const {accessCode,launchUrl,newLinkRoute,restoreContext}=await import('../link-origin.js')
  const {encodeAccessFile,decodeAccessFile,inspectIncoming}=await import('../access-file.js')
  assert.equal(newLinkRoute().webBase,null)
  assert.equal(newLinkRoute().origin,'')
  for(const base of [undefined,webBase]){
    calls.length=0
    const phrase=randomId()
    const item={...await owner.shareLink(ids,{ttl:3600,phrase,webBase:base}),label:'Dossier'}
    const code=accessCode(item.url)
    assert.ok(code.startsWith(base?'GUUU1.':'GUUU2.'))
    const text=Buffer.from(code.slice(6),'base64url').toString()
    assert.ok(!text.includes('guuu.fr') && !text.includes(phrase) && !text.includes(config.secretKey))
    const wrapped=launchUrl(code,'https://b.example.org:8443/s/')
    const route=await inspectIncoming(wrapped)
    assert.equal(route.webBase,base??null)
    assert.equal(route.origin,config.url)
    assert.deepEqual(await inspectIncoming(code),route)
    assert.deepEqual(await inspectIncoming(wrapped.replace('b.example.org:8443/s/','c.example.org/app/')),route)
    const file=await encodeAccessFile(wrapped)
    assert.equal(await decodeAccessFile(file),item.url)
    if(base){
      const changed=item.url.replace(base,'https://c.example.org/')
      await assert.rejects(inspectIncoming(changed))
      for(const input of [changed,route.fragment]) assert.deepEqual(await inspectIncoming(restoreContext(input,base)),route)
      assert.throws(()=>restoreContext(code,base))
      await assert.rejects(inspectIncoming(restoreContext(route.fragment,'https://wrong.example.org/')))
    }
    for(const bad of [route.fragment,code.slice(0,-5),code+'=',code.replace(/^GUUU./,'GUUU9')])
      await assert.rejects(inspectIncoming(bad))
    assert.deepEqual(calls,['PUT'])
    await owner.saveLinks([item])
    const [stored]=await owner.loadLinks()
    assert.equal(stored.url,item.url)
    const guest=await openLink(route.fragment,phrase,undefined,undefined,{...route,confirmed:true})
    assert.equal(guest.entries[0].name,'Dossier privé')
    guest.lock()
    await owner.revokeDirectLink(stored)
    await assert.rejects(openLink(route.fragment,phrase,undefined,undefined,{...route,confirmed:true}),LinkError)
    assert.equal(calls.filter(method=>method==='DELETE').length,1)
  }
})

test('Stockage privé du lanceur · profils, concurrence, reprise et oubli des capacités',async t=>{
  const {sha256}=await import('../crypto.js')
  const {owner,ids,password}=await setup(t,2)
  const data=new Map(), profile=randomId()
  async function bridge(op,key,value,expected){
    if(op==='get') return data.get(key)??null
    if(expected!==await sha256(data.get(key)??'')) throw Error('conflit')
    if(op==='set') data.set(key,value)
    else data.delete(key)
    return true
  }
  owner.bindShareStore(profile,bridge)
  const link={...await owner.shareLink(ids,{ttl:3600}),label:'Dossier'}
  assert.deepEqual(await owner.loadLinks(),[])
  assert.equal(await owner.saveLinks([link]),true)
  await owner.receivedLinks(profile,{url:link.url,count:1,expires:link.expires})
  const copy=await open(config,password,{reference:owner.reference})
  t.after(()=>copy.lock())
  copy.bindShareStore(profile,bridge)
  assert.deepEqual(await copy.loadLinks(),[link])
  assert.equal((await copy.receivedLinks(profile))[0].url,link.url)
  for(const raw of data.values()) assert.ok(!atob(raw).includes(link.url))
  await assert.rejects(copy.receivedLinks(randomId()))
  await owner.saveLinks([])
  await assert.rejects(copy.saveLinks([link]))
  assert.deepEqual(await copy.loadLinks(),[])
  await copy.forgetReceived(profile)
  assert.equal(data.size,0)
})
