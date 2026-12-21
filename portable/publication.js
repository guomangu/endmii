import {seal,unseal,createKeys,unlockKeys} from './crypto.js'
import {bounded,pause,retryDelay} from './s3.js'

const BLOCK=4194304, PAGE=524288, INDEX=1024
const encode=s=>new TextEncoder().encode(s)
const pack=o=>encode(JSON.stringify(o))
function assert(ok,msg='Publication invalide ou incomplète'){
  if(!ok) throw new Error(msg)
}
function parse(bytes){
  const s=new TextDecoder('utf-8',{fatal:true}).decode(bytes), value=JSON.parse(s)
  assert(JSON.stringify(value)===s)
  return value
}
function exact(o,keys){assert(o && Object.keys(o).sort().join(' ')===keys.split(' ').sort().join(' '))}
function b64(bytes){
  let s=''
  for(let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(s).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
function raw(s,n){
  assert(typeof s==='string' && (!n||s.length===Math.ceil(n*4/3)))
  const b=Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),x=>x.charCodeAt(0))
  assert(b64(b)===s && (!n||b.length===n))
  return b
}
const rand=(n=16)=>b64(crypto.getRandomValues(new Uint8Array(n)))
const aes=b=>crypto.subtle.importKey('raw',b,'AES-GCM',false,['encrypt','decrypt'])
const digest=async b=>b64(new Uint8Array(await crypto.subtle.digest('SHA-256',b)))
function originCheck(origin){
  const u=new URL(origin)
  assert(u.protocol==='https:' && u.origin===origin,'Origine HTTPS requise')
}
async function lock(bytes,phrase,context){
  assert(typeof phrase==='string' && [...phrase.trim()].length>=16 && new Set(phrase).size>=8 && phrase.length<=1024,'Phrase de 16 caractères minimum, suffisamment variée.')
  const {key,envelope}=await createKeys(phrase,context)
  return {envelope:b64(envelope),box:b64(await seal(key,bytes,context))}
}
async function unlock(o,phrase,context){
  exact(o,'envelope box')
  assert(typeof phrase==='string' && phrase.length<=1024,'Phrase requise')
  const key=await unlockKeys(raw(o.envelope,184),phrase,context)
  return unseal(key,raw(o.box),context)
}
function decode(fragment){
  assert(fragment.startsWith('#pub1=') && fragment.length<4096)
  const p=parse(raw(fragment.slice(6)))
  exact(p,'v origin id read key')
  assert(p.v===1)
  originCheck(p.origin)
  raw(p.id,16); raw(p.read,32)
  if(typeof p.key==='string')raw(p.key,32)
  else {exact(p.key,'envelope box');raw(p.key.envelope,184);raw(p.key.box,61)}
  return p
}
export const publicationOrigin=f=>decode(f).origin
export const publicationProtected=f=>typeof decode(f).key!=='string'

async function request(origin,route,data,token,signal,max=0){
  originCheck(origin)
  const body=JSON.stringify(data)
  for(let attempt=0;;attempt++){
    signal?.throwIfAborted()
    const timeout=AbortSignal.timeout(90000)
    let response
    try{
      response=await fetch(origin+'/portable/publications/v1/'+route,{
        method:'POST',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',
        signal:signal?AbortSignal.any([signal,timeout]):timeout,
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body})
      if(response.ok){
        const bytes=await bounded(response,max||1048576)
        return max?bytes:JSON.parse(new TextDecoder().decode(bytes))
      }
      await response.body?.cancel()
    }catch(error){
      signal?.throwIfAborted()
      if(response || route==='commit')throw error
    }
    // Resolve a lost commit via status before replaying its original requestId.
    const status=response?.status||0
    const delay=route==='commit'?null:retryDelay(status,attempt,response?.headers.get('Retry-After'))
    if(delay===null)throw Object.assign(new Error(status===409?'Révision modifiée. Rouvrez le lien.':'Publication indisponible ('+status+')'),{status})
    await pause(delay,signal)
  }
}

export async function publicationStore(key,scope){
  assert(typeof scope==='string' && scope.length)
  if(key instanceof Uint8Array)key=await aes(key)
  const prefix=await digest(pack(['pub1',scope]))
  const db=await new Promise((resolve,reject)=>{
    const r=indexedDB.open('guuu-publications-v1-'+prefix,1)
    r.onupgradeneeded=()=>r.result.createObjectStore('records')
    r.onsuccess=()=>resolve(r.result)
    r.onerror=()=>reject(r.error)
  })
  const stamps=new Map()
  function rows(){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('records','readonly')
      const r=tx.objectStore('records').getAll()
      tx.oncomplete=()=>resolve(r.result)
      tx.onabort=()=>reject(tx.error)
    })
  }
  async function list(){
    const snapshot=await rows()
    const records=await Promise.all(snapshot.map(async({id,box})=>{
      const r=parse(await unseal(key,box,'pub1:local:'+prefix+':'+id))
      assert(id===r.id)
      return r
    }))
    for(const {id,stamp} of snapshot)if(!stamps.has(id))stamps.set(id,stamp??'legacy')
    return records
  }
  // Hold the transaction only across IndexedDB requests, never across WebCrypto.
  function replace(id,box,insert=false){
    const expected=insert?undefined:stamps.get(id)
    const stamp=rand()
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('records','readwrite')
      const store=tx.objectStore('records')
      const get=store.get(id)
      let conflict=false
      get.onsuccess=()=>{
        const current=get.result?(get.result.stamp??'legacy'):undefined
        if(current!==expected){conflict=true;tx.abort();return}
        if(box)store.put({id,box,stamp},id)
        else store.delete(id)
      }
      tx.oncomplete=()=>{
        if(box)stamps.set(id,stamp)
        else stamps.delete(id)
        resolve()
      }
      tx.onabort=()=>reject(conflict?Object.assign(new Error('Registre modifié dans une autre fenêtre.'),{status:409}):tx.error)
    })
  }
  async function save(r,method='put'){
    const id=r.id
    assert(id==='config'||raw(id,16))
    const box=await seal(key,pack(r),'pub1:local:'+prefix+':'+id)
    await replace(id,box,method==='add')
  }
  const context='pub1:kit:'+prefix
  return {list,save,remove:id=>replace(id,null),close:()=>db.close(),
    async exportKit(id,phrase){
      raw(id,16)
      const record=(await list()).find(r=>r.id===id)
      assert(record)
      // Cached ciphertext references are an optimisation, never needed for recovery.
      const {reuse,staged,...portable}=record
      const bound=await seal(key,pack(portable),context)
      return JSON.stringify({v:1,...await lock(bound,phrase,context)})
    },
    async importKit(s,phrase){
      assert(typeof s==='string' && s.length<64*1024**2)
      const {v,...box}=parse(encode(s))
      assert(v===1)
      const bound=await unlock(box,phrase,context)
      const r=parse(await unseal(key,bound,context)),p=decode(r.fragment)
      assert(p.id===r.id && p.origin===r.origin)
      raw(r.manage,32);raw(r.key,32)
      await save(r,'add')
      return r
    }}
}

function validate(entries){
  assert(Array.isArray(entries) && entries.length>0)
  const paths=new Set(), ids=new Set()
  let total=0
  for(const e of entries){
    assert(typeof e.path==='string' && e.path.length<=4096 && !/[\\:\x00-\x1f]/.test(e.path)
      && e.path.split('/').every(x=>x && x!=='.' && x!=='..') && !paths.has(e.path))
    assert(typeof e.id==='string' && e.id && !ids.has(e.id) && !e.symlink)
    paths.add(e.path);ids.add(e.id)
    assert(Number.isSafeInteger(e.size) && e.size>=0 && (!e.folder||!e.size))
    total+=e.size
  }
  assert(Number.isSafeInteger(total))
  return total
}
const typeOf=t=>typeof t==='string' && /^(audio|video|image)\/[a-z0-9.-]{1,60}$/i.test(t)?t:'application/octet-stream'
const context=(id,v,role,index)=>JSON.stringify(['pub1',id,v,role,index])
const catalogHash=refs=>digest(encode(refs.map(o=>[o.objectId,o.size,o.digest,o.role].join(':')+'\n').join('')))
export async function publish({origin,token,put,matches,entries,read,check,save,phrase='',previous,signal,progress}){
  originCheck(origin)
  const total=validate(entries)
  await check()
  const id=previous?.id??rand(), key=previous?.key??rand(32), manage=previous?.manage??rand(32)
  const reader=previous?decode(previous.fragment).read:rand(32)
  if(previous){
    const link=decode(previous.fragment)
    assert(!previous.revoked && previous.origin===origin && link.origin===origin && link.id===id && !phrase)
    assert(typeof link.key!=='string'||link.key===key)
    raw(manage,32)
    raw(previous.createId,16)
  }
  const fragment=previous?.fragment??'#pub1='+b64(pack({v:1,origin,id,read:reader,
    key:phrase?await lock(raw(key,32),phrase,'pub1:link:'+id):key}))
  const master=await aes(raw(key,32))
  const record={id,origin,key,manage,fragment,reuse:previous?.reuse,version:previous?.version??0,
    createId:previous?.createId??rand(),selection:entries.map(({id,path,size,folder,sourceHash})=>({id,path,size,folder:!!folder,sourceHash}))}
  const call=(route,data,auth=manage)=>request(origin,route,{id,...data},auth,signal)
  // A lost commit response is resolved before reserving any new attempt.
  if(previous?.attempt){
    const attempt=previous.attempt
    const state=await call('status',{attempt})
    if(state.state==='committed'){
      assert(previous.commit && state.version===previous.version+1,
        'Une autre révision est active. Vérifiez le registre de gestion.')
      const guest=await openPublication(fragment,origin,'',signal,key)
      assert(guest.rootId===previous.commit.rootId && guest.version===state.version)
      const recovered={...previous,version:state.version,unverified:false}
      delete recovered.attempt;delete recovered.commit;delete recovered.beginId
      await save(recovered)
      return recovered
    }
    assert(state.version===record.version,'Révision distante modifiée.')
    if(state.state==='draft')await call('abort',{attempt})
  }
  await save(record)
  if(!record.version)await call('create',{requestId:record.createId,
    readHash:await digest(encode('pub1:read:'+id+':'+reader)),
    manageHash:await digest(encode('pub1:manage:'+id+':'+manage))},token)
  const expectedVersion=record.version
  record.beginId=previous?.beginId && !previous.attempt ? previous.beginId : rand()
  await save(record)
  const {attempt,version}=await call('begin',{expectedVersion,requestId:record.beginId})
  raw(attempt,16);assert(version===expectedVersion+1)
  record.attempt=attempt
  await save(record)
  const refs=[],pages=[],reuse=[]
  const known=new Map((previous?.reuse||[]).map(r=>[r.source,r]))
  async function upload(role,bytes){
    const hash=await digest(bytes)
    for(let i=0;i<5;i++){
      const objectId=rand()
      try{await put(id,objectId,bytes,signal)}
      catch(e){if(e.status===412 && i<4)continue;throw e}
      const ref={objectId,size:bytes.length,digest:hash,role}
      refs.push(ref)
      return ref
    }
  }
  const staged=new Map((previous?.staged||[]).map(r=>[r.source,r]))
  let done=0, page=[],length=2,lastSaved=0
  async function flush(){
    if(!page.length)return
    pages.push(await upload('page',await seal(master,pack(page),context(id,version,'page',pages.length))))
    page=[];length=2
  }
  const controller=new AbortController()
  signal=signal?AbortSignal.any([signal,controller.signal]):controller.signal
  async function transfer(e){
    // Source journal add events are immutable. Never infer identity from the name or size.
    const proven=!e.folder && e.size>0 && /^[a-f0-9]{64}$/.test(e.sourceHash)
    let old=proven && known.get(e.id)
    const candidate=proven && matches && staged.get(e.id)
    if(candidate && candidate.hash===e.sourceHash && candidate.file.revision===version){
      let intact=true
      for(const ref of candidate.refs){
        if(!await matches(id,ref,signal)){intact=false;break}
      }
      if(intact)old=candidate
    }
    if(old && old.hash===e.sourceHash && old.file.size===e.size && old.file.revision<=version){
      for(const ref of old.refs)refs.push(ref)
      reuse.push(old)
      done+=e.size
      progress?.(done)
      return {...old.file,path:e.path,type:typeOf(e.type)}
    }
    const owned=[]
    async function store(role,bytes){
      const ref=await upload(role,bytes)
      if(proven)owned.push(ref)
      return ref
    }
    const file={id:rand(),path:e.path,size:e.size,type:typeOf(e.type),folder:!!e.folder,key:rand(32),blocks:[]}
    const fk=await aes(raw(file.key,32))
    const indexed=e.size>BLOCK
    let batch=[]
    if(indexed)file.index=[]
    for(let start=0;start<e.size;start+=BLOCK){
      signal?.throwIfAborted()
      const end=Math.min(e.size,start+BLOCK),bytes=await read(e,start,end,signal)
      assert(bytes.length===end-start)
      const ref=await store('data',await seal(fk,bytes,context(id,version,file.id,start/BLOCK)))
      if(indexed){
        batch.push(ref)
        if(batch.length===INDEX || end===e.size){
          const aad=context(id,version,'index:'+file.id,file.index.length)
          file.index.push(await store('page',await seal(fk,pack(batch),aad)))
          batch=[]
        }
      }else file.blocks.push(ref)
      done+=bytes.length
      progress?.(done)
    }
    if(proven){
      file.revision=version
      reuse.push({source:e.id,hash:e.sourceHash,file,refs:owned})
    }
    return file
  }
  // A failed sibling must stop before a new attempt can start.
  for(let i=0;i<entries.length;i+=2){
    const pair=await Promise.allSettled(entries.slice(i,i+2).map(e=>transfer(e).catch(error=>{
      controller.abort(error)
      throw error
    })))
    signal.throwIfAborted()
    for(const {value:file} of pair){
      const n=pack(file).length+1
      assert(n+2<=PAGE,'Fichier trop volumineux pour cette version.')
      if(length+n>PAGE)await flush()
      page.push(file);length+=n
    }
    // Only complete files. Interrupted files always restart with a fresh key.
    if(matches && (done-lastSaved>=BLOCK || (i+2)%128===0)){
      record.staged=reuse.filter(item=>item.file.revision===version)
      await save(record)
      lastSaved=done
    }
  }
  await flush()
  const root=pack({v:1,id,version,pages,total,count:entries.length})
  assert(root.length<=PAGE)
  const {objectId:rootId}=await upload('root',await seal(master,root,context(id,version,'root',0)))
  // Once catalogued, only the relay can attest a reusable object.
  if(record.staged){
    delete record.staged
    await save(record)
  }
  for(let i=0;i<refs.length;i+=1000)
    await call('catalog',{attempt,page:i/1000,objects:refs.slice(i,i+1000)})
  const catalogDigest=await catalogHash(refs)
  const deadline=Date.now()+86400000
  for(;;){
    assert(Date.now()<deadline,'Délai de vérification dépassé.')
    const state=await call('verify',{attempt})
    if(state.verified){assert(state.catalogDigest===catalogDigest);break}
    assert(!state.missing?.length,'Objets manquants.')
    await pause(350,signal)
  }
  record.reuse=reuse
  record.commit={attempt,rootId,expectedVersion,catalogDigest,requestId:rand()}
  await save(record)
  await check()
  signal?.throwIfAborted()
  try{assert((await call('commit',record.commit)).version===version)}
  catch(error){
    if(error.status && error.status<500)throw error
    await call('status',{attempt})
    assert((await call('commit',record.commit)).version===version)
  }
  delete record.attempt;delete record.commit;delete record.beginId
  record.version=version;record.unverified=true
  await save(record)
  try{
    const guest=await openPublication(fragment,origin,phrase,signal,previous?key:undefined)
    assert(guest.version===version && guest.rootId===rootId)
  }catch{throw new Error('Activation à vérifier. Conservez le kit de gestion.')}
  record.unverified=false
  await save(record)
  return record
}

function validateRef(ref,role,max){
  exact(ref,'objectId size digest role')
  raw(ref.objectId,16);raw(ref.digest,32)
  assert(ref.role===role && Number.isSafeInteger(ref.size) && ref.size>=29 && ref.size<=max+29)
}
export async function openPublication(fragment,approvedOrigin,phrase='',signal,ownerKey){
  const p=decode(fragment), {origin,id}=p
  assert(origin===approvedOrigin,'Origine non approuvée.')
  const key=ownerKey || (typeof p.key==='string'?p.key:b64(await unlock(p.key,phrase,'pub1:link:'+id)))
  const master=await aes(raw(key,32))
  const {version,rootId,size,digest:hash}=await request(origin,'open',{id},p.read,signal)
  assert(Number.isSafeInteger(version) && version>0)
  const pin='pub1:'+await digest(pack([origin,id]))
  const storage=globalThis.localStorage
  function fresh(){
    assert(Number(storage?.getItem(pin)||0)<=version,'Révision obsolète. Rouvrez le lien.')
  }
  async function get(ref,k,aad,s){
    fresh()
    const bytes=await request(origin,'object',{id,version,objectId:ref.objectId},p.read,s,ref.size)
    assert(bytes.length===ref.size && await digest(bytes)===ref.digest)
    return unseal(k,bytes,aad)
  }
  const ref={objectId:rootId,size,digest:hash,role:'root'}
  validateRef(ref,'root',PAGE)
  const root=parse(await get(ref,master,context(id,version,'root',0),signal))
  exact(root,'v id version pages total count')
  assert(root.v===1 && root.id===id && root.version===version && Array.isArray(root.pages))
  const files=new Map(),entries=[],seen=new Set([rootId])
  function unique(ref,role,max){
    validateRef(ref,role,max)
    assert(!seen.has(ref.objectId));seen.add(ref.objectId)
  }
  for(const [index,page] of root.pages.entries()){
    unique(page,'page',PAGE)
    const items=parse(await get(page,master,context(id,version,'page',index),signal))
    assert(Array.isArray(items) && items.length)
    for(const file of items){
      exact(file,'id path size type folder key blocks'+(file.index?' index':'')+(file.revision!==undefined?' revision':''))
      if(file.revision!==undefined)assert(Number.isSafeInteger(file.revision) && file.revision>=1 && file.revision<=version)
      const {id,path,size,type,folder,key,blocks}=file
      raw(id,16);raw(key,32)
      assert(typeof folder==='boolean' && type===typeOf(type) && Array.isArray(blocks))
      if(file.index){
        assert(size>BLOCK && !blocks.length && Array.isArray(file.index) && file.index.length===Math.ceil(size/BLOCK/INDEX))
        for(const ref of file.index)unique(ref,'page',PAGE)
      }else assert(blocks.length===Math.ceil(size/BLOCK))
      blocks.forEach((b,i)=>{
        unique(b,'data',BLOCK)
        assert(b.size===Math.min(BLOCK,size-i*BLOCK)+29)
      })
      entries.push({id,path,size,type,folder})
      files.set(id,file)
    }
  }
  assert(entries.length===root.count && validate(entries)===root.total)
  fresh()
  storage?.setItem(pin,String(version))
  // Keep only one decrypted block table, never the payload.
  let cache
  async function blockRef(f,k,i,s){
    if(!f.index)return f.blocks[i]
    const n=Math.floor(i/INDEX),ref=f.index[n]
    if(cache?.ref===ref)return cache.batch[i%INDEX]
    const batch=parse(await get(ref,k,context(id,f.revision??version,'index:'+f.id,n),s))
    assert(Array.isArray(batch) && batch.length===Math.min(INDEX,Math.ceil(f.size/BLOCK)-n*INDEX))
    const ids=new Set()
    batch.forEach((b,j)=>{
      validateRef(b,'data',BLOCK)
      assert(!ids.has(b.objectId) && !seen.has(b.objectId) && b.size===Math.min(BLOCK,f.size-(n*INDEX+j)*BLOCK)+29)
      ids.add(b.objectId)
    })
    cache={ref,batch}
    return batch[i%INDEX]
  }
  async function read(entry,start,end,s=signal){
    const f=files.get(entry.id)
    assert(f && !f.folder && Number.isSafeInteger(start) && Number.isSafeInteger(end)
      && start>=0 && end>=start && end<=f.size && end-start<=BLOCK*4,'Plage invalide.')
    const k=await aes(raw(f.key,32)),out=new Uint8Array(end-start)
    for(let i=Math.floor(start/BLOCK);i*BLOCK<end;i++){
      const chunk=await get(await blockRef(f,k,i,s),k,context(id,f.revision??version,f.id,i),s)
      out.set(chunk.subarray(Math.max(0,start-i*BLOCK),end-i*BLOCK),Math.max(0,i*BLOCK-start))
    }
    return out
  }
  return {version,rootId,entries,read}
}

export async function revokePublication({origin,id,manage}){
  const result=await request(origin,'revoke',{id,requestId:b64(raw(await digest(encode('pub1:revoke:'+id))).slice(0,16))},manage)
  assert(result.revoked===true,'Révocation non confirmée')
  return result
}
