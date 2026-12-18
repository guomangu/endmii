import {linkOrigin as relayOrigin} from '../link-origin.js'
import {test} from 'node:test'
import {setLinkOrigin as selectFixtureRelay} from '../link-origin.js'
// Historical relay exercises opt in explicitly, even without a web location.
test.beforeEach(()=>{selectFixtureRelay('https://guuu.fr')})
import {prefetch,bufferedChunks} from '../play-queue.js'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {createHash,createHmac} from 'node:crypto'
import {createLink,updateLink,openLink,revokeLink,LinkError,residualUntil,PERMANENT} from '../links.js'
import {randomId,seal,unseal} from '../crypto.js'

const origin='https://demo.s3.eu-west-1.amazonaws.com'
const cfg={url:origin,region:'eu-west-1',username:'demo',accessKey:'sample-key',secretKey:'private-example'}
const account=randomId(),secret=randomId(),id=randomId()
const dir={id:randomId(),parent:'',name:'Dossier',folder:true}
const nested={id:randomId(),parent:dir.id,name:'Archives',folder:true}
const file={id,name:'texte.txt',parent:nested.id,size:4,type:'text/plain',modified:1}
const entries=[dir,nested,file,{...file,parent:'',id:randomId(),name:'absent.txt'}]
const aes=key=>crypto.subtle.importKey('raw',Buffer.from(key,'hex'),'AES-GCM',false,['encrypt','decrypt'])
const create=(ttl,phrase)=>createLink(cfg,account,entries,[file.id,dir.id,nested.id],()=>secret,{origin:relayOrigin(),ttl,phrase})

// Independent SigV4 calculation from the exact request received by the fixture.
function signed(url){
  const [query,signature]=url.search.slice(1).split('&X-Amz-Signature=')
  const date=url.searchParams.get('X-Amz-Date')
  const scope=[date.slice(0,8),cfg.region,'s3','aws4_request']
  const hmac=(key,text)=>createHmac('sha256',key).update(text).digest()
  const key=scope.reduce(hmac,'AWS4'+cfg.secretKey)
  const canonical=['GET',url.pathname,query,'host:'+url.host+'\n','host','UNSIGNED-PAYLOAD'].join('\n')
  const digest=createHash('sha256').update(canonical).digest('hex')
  return hmac(key,['AWS4-HMAC-SHA256',date,scope.join('/'),digest].join('\n')).toString('hex')===signature
}

async function relay(t,site='https://guuu.fr'){
  const path='guuu-portable-v1/'+account+'/data/'+id+'/0'
  const state={data:await seal(await aes(secret),Buffer.from('test'),path),reads:0,violations:0}
  const keys={id:randomId(),readKey:randomId(),token:randomId()}
  t.mock.method(globalThis,'fetch',async(address,options)=>{
    const url=new URL(address)
    if(options.credentials==='omit' && options.cache==='no-store' && options.redirect==='error' &&
       options.referrerPolicy==='no-referrer'){
      const sibling=path.replace(id,entries[3].id)
      if(url.origin===origin && url.pathname==='/'+sibling && options.method==='GET' && signed(url))
        return new Response(await seal(await aes(secret),Buffer.from('next'),sibling))
      if(url.origin===origin && url.pathname==='/'+path && options.method==='GET' && signed(url)){
        state.reads++
        const status=state.failures?.shift()
        state.onRead?.(url)
        if(state.hold) return state.hold(options.signal)
        if(status) return new Response(null,{status})
        return new Response(state.data)
      }
      if(url.origin===site && options.method==='POST' && !url.search){
        const body=JSON.parse(options.body)
        if(url.pathname==='/portable/links' && Object.keys(body).sort().join()==='box,once,ttl' && !body.once){
          state.expires=body.ttl===null?8640000000000000:Date.now()+body.ttl*1000
          state.version=1
          state.box=body.box
          return Response.json(keys)
        }
        if(body.id===keys.id && url.pathname==='/portable/links/read' && body.readKey===keys.readKey)
          return state.box?Response.json({box:state.box,version:state.version,expires:state.expires}):new Response('',{status:404})
        if(body.id===keys.id && url.pathname==='/portable/links/update' && body.token===keys.token){
          if(!state.box) return new Response('',{status:404})
          if(state.fail) return new Response('',{status:503})
          if(body.version!==state.version) return new Response('',{status:409})
          state.box=body.box
          return Response.json({ok:true,version:++state.version,expires:state.expires})
        }
        if(body.id===keys.id && url.pathname==='/portable/links/revoke' && body.token===keys.token){
          state.box=null
          return Response.json({ok:true})
        }
      }
    }
    state.violations++
    return new Response('',{status:403})
  })
  return state
}

test('Lien protégé, sélection récursive dédoublonnée, blocs signés et révocation',async t=>{
  const state=await relay(t)
  const phrase='Phrase de démonstration'
  const link=await create(604800,phrase)
  const fragment=new URL(link.url).hash
  assert.ok(!fragment.includes(link.token))
  for(const text of [phrase,secret,cfg.secretKey,cfg.accessKey,file.name])
    assert.ok(!Buffer.from(state.box,'base64url').includes(text))
  await assert.rejects(openLink(fragment),{code:'phrase'})
  await assert.rejects(openLink(fragment,'Autre phrase fictive'),{code:'phrase'})
  const guest=await openLink(fragment,phrase)
  t.after(()=>guest.lock())
  assert.equal(guest.access,'reader')
  assert.deepEqual(guest.entries.map(e=>e.path),['Dossier','Dossier/Archives','Dossier/Archives/texte.txt'])
  assert.ok(guest.entries.every(e=>!('secret' in e) && !('signatures' in e)))
  await assert.rejects(guest.read(entries[3].id))
  assert.equal(state.reads,0)
  assert.equal(await (await guest.read(id)).text(),'test')
  state.data[14]^=1
  await assert.rejects(guest.read(id),LinkError)
  await revokeLink(link.id,link.token)
  await assert.rejects(openLink(fragment,phrase),LinkError)
  assert.equal(state.violations,0)
})

test('Expiration, manifeste corrompu et origines non autorisées',async t=>{
  const state=await relay(t)
  for(const ttl of [0,-1,604801,1.5]) await assert.rejects(create(ttl),LinkError)
  await assert.rejects(create(60,'court'),LinkError)
  const link=await create(60)
  const fragment=new URL(link.url).hash
  const key=await aes(fragment.split('.')[2])
  const box=state.box
  const manifest=JSON.parse(Buffer.from(await unseal(key,Buffer.from(box,'base64url'),'GUUU-link-v1/0')))
  assert.ok(!JSON.stringify(manifest).includes(cfg.secretKey))
  state.box=(box[0]==='a'?'b':'a')+box.slice(1)
  await assert.rejects(openLink(fragment),LinkError)
  for(const url of ['http://127.0.0.1','https://127.0.0.1','https://s3.bucket.local',
    'https://evil@demo.s3.amazonaws.com','https://demo.s3.amazonaws.com/path','https://bucket.s3.other.org']){
    manifest.common.url=url
    state.box=Buffer.from(await seal(key,Buffer.from(JSON.stringify(manifest)),'GUUU-link-v1/0')).toString('base64url')
    let prompts=0
    await assert.rejects(openLink(fragment,'',undefined,async()=>{prompts++;return false}),LinkError)
    assert.equal(prompts,url.endsWith('.org')?1:0)
  }
  state.box=box
  const guest=await openLink(fragment)
  t.after(()=>guest.lock())
  t.mock.method(Date,'now',()=>link.expires)
  await assert.rejects(guest.read(id),LinkError)
  assert.ok(guest.locked)
  await assert.rejects(openLink(fragment),LinkError)
  assert.equal(state.reads+state.violations,0)
})

test('Le domaine de réception et la révocation restent liés au domaine de création',async t=>{
  const {setLinkOrigin,resetLinkOrigin,linkOrigin,validateOrigin}=await import('../link-origin.js')
  const site='https://links.example.org'
  const state=await relay(t,site)
  const previous=globalThis.location
  t.after(()=>{globalThis.location=previous;resetLinkOrigin()})
  for(const bad of ['http://links.example.org',site+':443',site+'/s/',site+'?a',site+'#b',
    site+'@evil.org','https://localhost','https://169.254.169.254','https://storage.local'])
    assert.throws(()=>validateOrigin(bad))
  setLinkOrigin(site.toUpperCase()+'/')
  assert.equal(linkOrigin(),site)
  const pending=create(60)
  resetLinkOrigin()
  const link=await pending
  assert.ok(link.origin===site && new URL(link.url).origin===site)
  const fragment=new URL(link.url).hash
  globalThis.location={origin:'https://evil.example.org'}
  await assert.rejects(openLink(fragment),LinkError)
  const forged=fragment.slice(0,-32)+createHash('sha256').update(location.origin).digest('hex').slice(0,32)
  await assert.rejects(openLink(forged),LinkError)
  globalThis.location={origin:site}
  setLinkOrigin('https://guuu.fr')
  const guest=await openLink(fragment)
  guest.lock()
  await revokeLink(link.id,link.token,link.origin)
  assert.ok(!state.box)
  assert.equal(state.violations,0)
})

test('Historique chiffré local : isolation des comptes, corruption et verrouillage',async t=>{
  const {open}=await import('../engine.js')
  const {S3}=await import('../s3.js')
  const stores=new WeakMap(),local=new Map()
  const previous={location:globalThis.location,localStorage:globalThis.localStorage}
  t.after(()=>Object.assign(globalThis,previous))
  globalThis.location={origin:'https://guuu.fr'}
  globalThis.localStorage={getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)}
  t.mock.method(S3.prototype,'list',async()=>[])
  t.mock.method(S3.prototype,'put',async function(path,bytes){
    if(!stores.has(this)) stores.set(this,new Map())
    if(stores.get(this).has(path)) throw Object.assign(new Error(),{code:'exists'})
    stores.get(this).set(path,bytes.slice())
  })
  t.mock.method(S3.prototype,'get',async function(path){return stores.get(this).get(path)?.slice()})
  await relay(t)
  const owner=await open(cfg,randomId(),{create:true})
  const other=await open({...cfg,username:'other'},randomId(),{create:true})
  t.after(()=>other.lock())
  const item={...await create(3600),ids:[id],label:'Sélection privée'}
  assert.equal(await owner.saveLinks([item]),true)
  const profile=randomId()
  const received={url:item.url,expires:item.expires,count:1,phrase:'never'}
  await owner.receivedLinks(profile,received)
  const [restored]=await owner.receivedLinks(profile)
  assert.equal(restored.url,item.url)
  assert.equal(restored.phrase,undefined)
  assert.deepEqual(await owner.receivedLinks(randomId()),[])
  await assert.rejects(other.receivedLinks(profile))
  await assert.rejects(owner.receivedLinks(profile,{...received,url:item.url.replace('#link=','#pair=')}))
  for(let i=1;i<20;i++) await owner.receivedLinks(profile,{...received,url:item.url.replace(item.id,randomId())})
  await assert.rejects(owner.receivedLinks(profile,{...received,url:item.url.replace(item.id,randomId())}),/Vingt accès/)
  assert.equal((await owner.receivedLinks(profile)).length,20)
  const slot='guuu:received:v1:'+profile
  assert.ok(!Buffer.from(local.get(slot),'base64').includes(item.url))
  local.delete(slot)
  const [[key,cipher]]=local
  for(const secret of [item.url,item.token,item.label,id]) assert.ok(!Buffer.from(cipher,'base64').includes(secret))
  assert.ok((await owner.loadLinks())[0].url===item.url)
  assert.equal((await other.loadLinks()).length,0)
  await other.saveLinks([item])
  const otherKey=[...local.keys()].find(k=>k!==key)
  local.set(otherKey,cipher)
  await assert.rejects(other.loadLinks(),/illisible/)
  await assert.rejects(owner.saveLinks([item,item]))
  await assert.rejects(owner.saveLinks([{...item,ids:Array(10001).fill(id)}]))
  const many=Array.from({length:51},()=>{
    const next=randomId()
    return {...item,id:next,url:item.url.replace(item.id,next)}
  })
  assert.equal(await owner.saveLinks(many.slice(0,50)),true)
  assert.ok(!local.get(key).startsWith('{'))
  const documentBefore=globalThis.document
  try{
    globalThis.document={head:{querySelectorAll:()=>[]}}
    await assert.rejects(owner.saveLinks(many),/désactivée/)
    assert.equal((await owner.loadLinks()).length,50)
  }finally{
    if(documentBefore===undefined) delete globalThis.document
    else globalThis.document=documentBefore
  }
  assert.equal(await owner.saveLinks(many),true)
  assert.deepEqual((await owner.loadLinks()).map(row=>row.id),many.map(row=>row.id))
  const paged=JSON.parse(local.get(key))
  assert.equal(paged.pages.length,6)
  assert.ok(!local.get(key).includes(item.token))
  local.set(key,JSON.stringify({...paged,pages:paged.pages.reverse()}))
  assert.equal(await owner.saveLinks([]),false)
  await assert.rejects(owner.loadLinks(),/illisible/)
  const heavy=many.slice(0,2).map(row=>({...row,ids:Array(8001).fill(id)}))
  local.set(key,cipher)
  await owner.loadLinks()
  assert.equal(await owner.saveLinks(heavy),true)
  assert.equal((await owner.loadLinks())[1].ids.length,8001)
  assert.throws(()=>owner.checkLinkCapacity(many,Array(10001).fill(id)))
  local.set(key,(cipher[0]==='a'?'b':'a')+cipher.slice(1))
  await assert.rejects(owner.loadLinks(),/illisible/)
  owner.lock()
  await assert.rejects(owner.saveLinks([]))
  await assert.rejects(owner.loadLinks())
})

test('Actualisation à URL fixe : déplacement, preuve propriétaire, consentement et conflit',async t=>{
  const state=await relay(t)
  const ownerKey=await aes(randomId()),phrase='Phrase de démonstration'
  const link=await createLink(cfg,account,entries,[dir.id],()=>secret,{origin:relayOrigin(),ttl:3600,phrase,ownerKey})
  const fragment=new URL(link.url).hash
  const snapshot=state.box
  const added={...file,id:randomId(),name:'ajout.txt'}
  const changed=[dir,nested,{...file,parent:''},added,entries[3]]
  const signal=new AbortController().signal
  let approvals=0
  const confirm=async({files,changes,origin,version,expires})=>{
    assert.deepEqual(changes,[{action:'Ajout',path:'Dossier/Archives/ajout.txt'},
      {action:'Retrait',path:'Dossier/Archives/texte.txt'}])
    approvals++
    assert.deepEqual(files.map(f=>f.path),['Dossier/Archives/ajout.txt'])
    assert.equal(origin,link.origin)
    assert.equal(version,link.version)
    assert.equal(expires,link.expires)
    return true
  }
  const update=(options={},item=link,list=changed)=>updateLink(cfg,account,list,item,()=>secret,
    {signal,ownerKey,phrase,confirm,unchanged(){},refresh:async()=>{},...options})
  await assert.rejects(update({phrase:'autre phrase incorrecte'}),{code:'phrase'})
  await assert.rejects(update({ownerKey:await aes(randomId())}),LinkError)
  await assert.rejects(update({},{...link,ids:[entries[3].id]}),LinkError)
  await assert.rejects(update({},{...link,origin:'https://other.example.org'}),LinkError)
  await assert.rejects(update({confirm:async({files,folders})=>{
    assert.equal(files.length,0)
    assert.deepEqual(folders.map(f=>f.id),[dir.id])
    return false
  }},link,[dir]),/annulée/)
  await assert.rejects(update({},link,[added]),LinkError)
  assert.equal(approvals,0)
  await assert.rejects(update({confirm:async()=>false}),/annulée/)
  state.fail=true
  await assert.rejects(update(),LinkError)
  state.fail=false
  assert.ok(state.box===snapshot && state.version===1)
  let ready
  const barrier=new Promise(resolve=>{ready=resolve})
  let arrivals=0
  const refresh=async()=>{if(++arrivals===2) ready();await barrier}
  const results=await Promise.allSettled([update({refresh}),update({refresh})])
  assert.equal(arrivals,2)
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.match(results.find(r=>r.status==='rejected').reason.message,/ailleurs/)
  const result=results.find(r=>r.status==='fulfilled').value
  assert.deepEqual(result,{version:2,expires:link.expires})
  await assert.rejects(update(),/ailleurs/)
  await assert.rejects(openLink(fragment,'autre phrase incorrecte'),{code:'phrase'})
  const guest=await openLink(fragment,phrase)
  t.after(()=>guest.lock())
  assert.deepEqual(guest.entries.map(e=>e.id),[dir.id,nested.id,added.id])
  const next={...link,...result}
  await assert.rejects(update({confirm:async()=>true,refresh:()=>revokeLink(link.id,link.token,link.origin)},next),LinkError)
  assert.ok(!state.box && state.version===2 && !state.violations)
})

test('Adresse permanente, reprise après sept jours et sélection immuable en automatique',async t=>{
  const state=await relay(t),ownerKey=await aes(randomId())
  const link=await createLink(cfg,account,entries,[dir.id],()=>secret,{origin:relayOrigin(),ttl:null,ownerKey})
  const fragment=new URL(link.url).hash
  const options={signal:new AbortController().signal,ownerKey,automatic:true,unchanged(){},refresh:async()=>{}}
  const rotate=(list,overrides={})=>updateLink(cfg,account,list,link,()=>secret,{...options,...overrides})
  assert.equal(link.expires,8640000000000000)
  assert.equal(await rotate(entries),undefined)
  const now=Date.now()
  t.mock.method(Date,'now',()=>now+8*86400000)
  await assert.rejects(openLink(fragment),/renouveler/)
  await assert.rejects(rotate([...entries,{...file,id:randomId()}]),/modifiée/)
  await assert.rejects(rotate([...entries,{...nested,id:randomId()}]),/modifiée/)
  await assert.rejects(rotate(entries,{ownerKey:await aes(randomId())}),LinkError)
  assert.equal(state.version,1)
  const renewed=await rotate(entries)
  assert.equal(renewed.version,2)
  assert.ok(renewed.accessUntil>Date.now() && renewed.accessUntil<=Date.now()+604800000)
  const reader=await openLink(fragment)
  t.after(()=>reader.lock())
  assert.equal(await (await reader.read(id)).text(),'test')
  await revokeLink(link.id,link.token)
  await assert.rejects(openLink(fragment),LinkError)
})

test('Dossiers vides homonymes, racines isolées et absence de droits sur les dossiers',async t=>{
  const state=await relay(t)
  const other={...nested,id:randomId()}
  const child={...other,id:randomId(),parent:other.id,name:'Vide'}
  const link=await createLink(cfg,account,[dir,nested,other,child],[nested.id,other.id],
    ()=>assert.fail('Pas de clé fichier'),{origin:relayOrigin(),ttl:300})
  const fragment=new URL(link.url).hash
  const guest=await openLink(fragment)
  t.after(()=>guest.lock())
  assert.deepEqual(guest.entries.map(e=>[e.name,e.parent]),[['Archives',''],['Archives',''],['Vide',other.id]])
  assert.ok(guest.entries.every(e=>e.folder))
  await assert.rejects(guest.read(other.id),LinkError)
  await assert.rejects(guest.chunks(child.id).next(),LinkError)
  const key=await aes(fragment.split('.')[2])
  const text=Buffer.from(await unseal(key,Buffer.from(state.box,'base64url'),'GUUU-link-v1/0')).toString()
  assert.ok(!text.includes(dir.id) && !text.includes(dir.name))
  assert.equal(state.reads+state.violations,0)
})

test('Ancien manifeste par chemin, rejet des parents et chemins incohérents',async t=>{
  const state=await relay(t)
  const link=await create(300),fragment=new URL(link.url).hash
  const key=await aes(fragment.split('.')[2])
  const manifest=JSON.parse(Buffer.from(await unseal(key,Buffer.from(state.box,'base64url'),'GUUU-link-v1/0')))
  const replace=async value=>{
    state.box=Buffer.from(await seal(key,Buffer.from(JSON.stringify(value)),'GUUU-link-v1/0')).toString('base64url')
  }
  for(const mutate of [
    m=>m.treeVersion=2,
    m=>delete m.treeVersion,
    m=>delete m.folders,
    m=>m.folders[0].parent=nested.id,
    m=>m.files[0].parent=dir.id,
    m=>m.folders[0].id=file.id,
    m=>m.folders[1].path='Autre/Archives',
    m=>m.files[0].parent=randomId()
  ]){
    const changed=structuredClone(manifest)
    mutate(changed)
    await replace(changed)
    await assert.rejects(openLink(fragment),LinkError)
  }
  manifest.v=1
  delete manifest.treeVersion
  delete manifest.folders
  delete manifest.files[0].parent
  await replace(manifest)
  const guest=await openLink(fragment)
  t.after(()=>guest.lock())
  const [first,second,last]=guest.entries
  assert.ok(first.folder && second.folder && !last.folder)
  assert.equal(second.parent,first.id)
  assert.equal(last.parent,second.id)
  assert.equal(await (await guest.read(last.id)).text(),'test')
})

test('Le lecteur 5377685 ouvre les fichiers du nouveau partage sans exposer de dossier ou de clé',async t=>{
  const revision='53776855f331cf27a57ea0de857ad937ea17ae7604c3f5d882e4f58ccc656fc3'
  const git=(...args)=>execFileSync('git',args,{cwd:new URL('../../',import.meta.url),encoding:'utf8',stdio:['ignore','pipe','pipe']})
  try{git('cat-file','-e',revision+'^{commit}')}
  catch{return t.skip('Historique 5377685 absent de cette distribution')}
  const source=git('show',revision+':portable/links.js')
    .replaceAll("from './","from '"+new URL('../',import.meta.url).href)
  const legacy=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
  const state=await relay(t)
  const empty={...nested,id:randomId(),name:'Vide'}
  const link=await createLink(cfg,account,[...entries,empty],[dir.id],()=>secret,{origin:relayOrigin(),ttl:300})
  const fragment=new URL(link.url).hash
  const reader=await legacy.openLink(fragment)
  t.after(()=>reader.lock())
  assert.deepEqual(reader.entries.map(e=>e.path),['Dossier/Archives/texte.txt'])
  assert.ok(reader.entries.every(e=>!('secret' in e) && !('signatures' in e)))
  await assert.rejects(reader.read(empty.id))
  await assert.rejects(reader.read(entries[3].id))
  assert.equal(await (await reader.read(id)).text(),'test')
  assert.equal(state.reads,1)
  assert.equal(state.violations,0)
})

for(const webBase of [null,'https://guuv.fr/portable/']) test((webBase?'Site · ':'Code autonome · ')+'Partage v2 lié au site, au chemin et au relais avant lecture et après actualisation',async t=>{
  const {parseLink}=await import('../link-origin.js')
  const origin='https://relay.example.org'
  const state=await relay(t,origin)
  const ownerKey=await aes(randomId())
  const link=await createLink(cfg,account,entries,[dir.id],()=>secret,{origin,webBase,ttl:3600,ownerKey})
  const incoming={...parseLink(link.url),confirmed:true}
  const open=({fragment,...route})=>openLink(fragment,'',undefined,undefined,route)
  const digest=value=>createHash('sha256').update(value).digest('hex').slice(0,32)
  const stripped=incoming.fragment.split('.').slice(0,4).join('.')
  const other='https://guuv.fr/'
  const forged=digest(JSON.stringify(['GUUU-cap-v2',other,origin,'link',link.id,'0']))
  for(const changed of [
    {webBase:other},{origin:'https://other.example.org'},
    {webBase:other,fragment:incoming.fragment.replace(/\.[a-f0-9]{32}\.v2\./,'.'+forged+'.v2.')},
    {webBase:undefined,fragment:stripped+'.'+digest(origin)},
    {webBase:undefined,origin:'https://guuu.fr',fragment:stripped}
  ]) await assert.rejects(open({...incoming,...changed}),LinkError)
  assert.equal(fetch.mock.callCount(),1)
  await open(incoming)
  await updateLink(cfg,account,entries,link,()=>secret,{signal:new AbortController().signal,
    ownerKey,unchanged(){},refresh:async()=>{},confirm:async()=>true})
  assert.equal(state.version,2)
  await open(incoming)
  await revokeLink(link.id,link.token,link.origin)
  assert.equal(state.box,null)
  assert.equal(state.violations,0)
})

test('Plages invitées : même bloc signé, erreurs définitives et annulation',async t=>{
  const state=await relay(t)
  const link=await create(3600,'')
  const guest=await openLink(new URL(link.url).hash)
  t.after(()=>guest.lock())
  const read=async signal=>{
    for await(const bytes of guest.chunks(id,0,{mediaRange:true,signal})) return Buffer.from(bytes).toString()
  }
  state.failures=[503,502]
  assert.equal(await read(),'test')
  assert.equal(state.reads,3)
  state.failures=[404]
  await assert.rejects(read(),{code:'missing'})
  state.data[14]^=1
  await assert.rejects(read(),{code:'integrity'})
  assert.equal(state.reads,5)
  state.failures=[503,503,503,503]
  await assert.rejects(read(),{code:'network'})
  assert.equal(state.reads,9)
  state.failures=[503]
  const abort=new AbortController()
  state.onRead=()=>setTimeout(()=>abort.abort(),0)
  const pending=read(abort.signal)
  await assert.rejects(pending,{name:'AbortError'})
  assert.equal(state.reads,10)
  state.onRead=null
  state.failures=[403]
  await assert.rejects(read(),{code:'denied'})
  assert.equal(state.reads,11)
  assert.equal(state.violations,0)
})

test('Retrait confirmé : lecture en vol interrompue et notification intercontextes',async t=>{
  const state=await relay(t)
  const link=await create(3600)
  assert.equal(residualUntil(link),link.expires)
  assert.equal(residualUntil({...link,expires:PERMANENT,accessUntil:link.expires}),null)
  const fragment=new URL(link.url).hash
  const guest=await openLink(fragment)
  const remote=await import("../links.js?peer")
  const peer=await remote.openLink(fragment)
  t.after(()=>{guest.lock();peer.lock()})
  await assert.rejects(revokeLink(link.id,randomId(),link.origin))
  assert.equal(guest.locked,false)
  const started=Promise.withResolvers()
  state.hold=signal=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
    started.resolve()
  })
  const reading=assert.rejects(guest.read(id),{name:'AbortError'})
  await started.promise
  await revokeLink(link.id,link.token,link.origin)
  await reading
  if(!peer.signal.aborted) await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Notification absente')),1500)
    peer.signal.addEventListener('abort',()=>{clearTimeout(timer);resolve()},{once:true})
  })
  for(const session of [guest,peer]){
    assert.equal(session.revoked,true)
    assert.equal(session.signal.aborted,true)
    assert.deepEqual(session.view().entries,[])
    await assert.rejects(session.chunks(id).next())
  }
  assert.equal(state.reads,1)
})

test('Un bloc autorisé ne signe aucun voisin, journal, index ni sauvegarde',async t=>{
  const state=await relay(t)
  const link=await create(300)
  const guest=await openLink(new URL(link.url).hash)
  t.after(()=>guest.lock())
  let signedURL
  state.onRead=url=>{signedURL=url}
  assert.equal(await (await guest.read(id)).text(),'test')
  const prefix='/guuu-portable-v1/'+account+'/'
  for(const path of ['data/'+entries[3].id+'/0','journal/'+randomId(),'index/manifest','backup/manifest','account.key']){
    const altered=new URL(signedURL)
    altered.pathname=prefix+path
    assert.equal(signed(altered),false)
    await assert.rejects(guest.chunks(path).next(),LinkError)
  }
  assert.equal(state.reads,1)
  assert.equal(state.violations,0)
})

test('Échéance effective du relais et compatibilité des réponses historiques',async t=>{
  const state=await relay(t)
  const link=await create(3600)
  const hash=new URL(link.url).hash
  for(const remaining of [Date.now()+60000,PERMANENT,undefined]){
    state.expires=remaining
    const session=await openLink(hash)
    t.after(()=>session.lock())
    assert.equal(session.expires,Math.min(remaining??PERMANENT,link.expires))
  }
  for(const value of [Date.now()-1,null,'0',Number.MAX_SAFE_INTEGER]){
    state.expires=value
    await assert.rejects(openLink(hash),LinkError)
  }
  assert.equal(state.reads,0)
})

for(const status of [401,403]) test('Refus '+status+' limité au fichier et aux requêtes en vol',async t=>{
  const state=await relay(t)
  const sibling=entries[3].id
  const link=await createLink(cfg,account,entries,[id,sibling],()=>secret,{origin:relayOrigin(),ttl:3600})
  const session=await openLink(new URL(link.url).hash)
  t.after(()=>session.lock())
  const cached=prefetch(session,{id,name:'test.wav',size:4})
  await cached.ready
  const started=Promise.withResolvers()
  let cancelled=false
  state.hold=signal=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>{cancelled=true;reject(signal.reason)},{once:true})
    started.resolve()
  })
  const pending=assert.rejects(session.read(id),{code:'denied'})
  await started.promise
  state.hold=null
  state.failures=[status]
  await assert.rejects(session.read(id),{code:'denied'})
  assert.ok(cancelled)
  await pending
  await assert.rejects(session.read(id),{code:'denied'})
  assert.equal(state.reads,3)
  assert.equal(cached.take().size,0)
  const bytes=new Uint8Array([42]),prefix=new Map([[0,bytes]])
  await assert.rejects(bufferedChunks(session,id,0,new AbortController(),prefix,1).next(),{code:'denied'})
  assert.equal(bytes[0],0)
  assert.ok(!session.locked && session.fileSignal(id).aborted)
  assert.ok(session.isDenied(id) && !session.isDenied(sibling))
  assert.equal(await (await session.read(sibling)).text(),'next')
  assert.equal(state.violations,0)
})
