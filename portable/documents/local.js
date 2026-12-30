// Local-only pilot. No Drive cache, remote credentials or network fallback.
import {createKeys,unlockKeys,randomId,seal,unseal,sha256} from '../crypto.js'

const base='documents-local-v1'
const validId=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
const draftLimit=2*1024*1024
const objectName=/^[a-f0-9]{64}\/(head|revisions\/[a-f0-9]{64}|blocks\/[a-f0-9]{64}\/(?:[0-9]|1[0-5]))$/

function check(ok){
  if(!ok) throw Error('Données documentaires locales invalides.')
}
function connect(scope){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('guuu-'+scope,1)
    request.onupgradeneeded=()=>{
      for(const name of ['profile','objects','drafts']) request.result.createObjectStore(name)
    }
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>resolve(request.result)
  })
}

export async function openLocal(password,partition='',active=()=>{}){
  check(partition==='' || validId(partition))
  const scope=partition ? base+'-'+partition : base
  active()
  const db=await connect(scope)
  const pending=new Set()
  let key,closed=false
  function guard(){
    if(closed) throw Error('Documents verrouillés.')
    active()
  }
  function close(){
    closed=true
    key=null
    for(const tx of pending){
      try{ tx.abort() }catch{ /* Already committed. */ }
    }
    db.close()
  }
  db.onversionchange=close
  db.onclose=close

  // Run every dependent read and write in the same transaction. Crypto runs outside.
  function transact(name,mode,run){
    return new Promise((resolve,reject)=>{
      guard()
      const tx=db.transaction(name,mode)
      pending.add(tx)
      let result,failure
      function attempt(fn){
        try{ fn() }catch(error){
          failure=error
          tx.abort()
        }
      }
      function on(request,fn){
        request.onsuccess=()=>attempt(()=>fn(request.result))
      }
      tx.onabort=()=>{
        pending.delete(tx)
        reject(failure || tx.error || Error('Transaction interrompue.'))
      }
      tx.oncomplete=()=>{
        pending.delete(tx)
        if(closed) reject(Error('Documents verrouillés.'))
        else resolve(result)
      }
      attempt(()=>run(tx.objectStore(Array.isArray(name)?name[0]:name),on,value=>{result=value}))
    })
  }
  const get=(name,path)=>transact(name,'readonly',(table,on,done)=>on(table.get(path),done))
  let space,envelope
  try{
    envelope=await get('profile',scope)
    guard()
    if(envelope===undefined){
      const created=await createKeys(password,scope)
      // If another tab won initialization, authenticate its envelope instead.
      envelope=await transact('profile','readwrite',(table,on,done)=>{
        on(table.get(scope),current=>{
          if(current===undefined) table.add(created.envelope,scope)
          done(current===undefined?created.envelope:current)
        })
      })
      if(envelope===created.envelope) key=created.key
    }
    guard()
    key??=await unlockKeys(envelope,password,scope)
    guard()
    space=await sha256(envelope)
    guard()
  }catch(error){ close(); throw error }
  const root='documents/v1/'+space+'/'
  function validate(path,bytes){
    check(typeof path==='string' && path.startsWith(root) && objectName.test(path.slice(root.length)))
    if(bytes!==undefined) check(bytes instanceof Uint8Array && bytes.length>=29 &&
      bytes.length<=29+4*1024*1024)
  }
  const store={
    simulated:true,qualified:true,
    async get(path){
      validate(path)
      return (await get('objects',path)) ?? null
    },
    async put(path,bytes,{create,match}){
      check(bytes instanceof Uint8Array)
      validate(path,bytes)
      check(create===true && match===undefined ||
        create===undefined && path.endsWith('/head') && typeof match==='string' && match)
      const row={bytes:new Uint8Array(bytes),etag:'"'+randomId()+'"'}
      return transact('objects','readwrite',(table,on,done)=>{
        on(table.get(path),current=>{
          if(create ? current!==undefined : current?.etag!==match)
            throw Object.assign(Error('Version locale modifiée.'),{status:412})
          table.put(row,path)
          done({etag:row.etag})
        })
      })
    },
    async list(prefix,cursor){
      check(typeof prefix==='string' && prefix.startsWith(root) &&
        (cursor==null || typeof cursor==='string' && cursor.startsWith(prefix)))
      const range=IDBKeyRange.bound(cursor??prefix,prefix+'\uffff',cursor!=null)
      return transact('objects','readonly',(table,on,done)=>{
        on(table.getAllKeys(range,129),keys=>done({keys:keys.slice(0,128),next:keys.length>128?keys[127]:null}))
      })
    }
  }

  // Serialize local edits across asynchronous encryption and compare draft versions
  // between tabs so closing a stale editor cannot clear another tab's changes.
  let queue=Promise.resolve()
  const versions=new Map()
  function ordered(fn){
    const result=queue.then(()=>{guard(); return fn()})
    queue=result.catch(()=>{})
    return result
  }
  const aad=id=>scope+'|draft|'+space+'|'+id
  async function change(id,row){
    await transact('drafts','readwrite',(table,on)=>{
      on(table.get(id),current=>{
        if(current?.version!==versions.get(id)) throw Object.assign(Error('Brouillon modifié ailleurs. Rouvrez le document.'),{status:409})
        if(row) table.put(row,id)
        else table.delete(id)
      })
    })
    versions.set(id,row?.version)
  }
  async function saveDraft(id,parent,bytes){
    guard()
    check(validId(id) && validId(parent) && bytes instanceof Uint8Array && bytes.length<=draftLimit)
    const plain=new Uint8Array(64+bytes.length)
    plain.set(new TextEncoder().encode(parent))
    plain.set(bytes,64)
    try{
      await ordered(async()=>{
        const cipher=await seal(key,plain,aad(id))
        await change(id,{version:randomId(),cipher})
      })
    }finally{ plain.fill(0) }
  }
  async function readDraft(id){
    check(validId(id))
    return ordered(async()=>{
      const row=await get('drafts',id)
      if(row===undefined){ versions.delete(id); return null }
      check(validId(row.version) && row.cipher instanceof Uint8Array && row.cipher.length<=draftLimit+64+29)
      const plain=await unseal(key,row.cipher,aad(id))
      try{
        guard()
        const parent=new TextDecoder().decode(plain.subarray(0,64))
        check(validId(parent))
        versions.set(id,row.version)
        return {parent,bytes:plain.slice(64)}
      }finally{ plain.fill(0) }
    })
  }
  async function clearDraft(id){
    check(validId(id))
    return ordered(()=>change(id,null))
  }
  async function isProfilePassword(candidate){
    guard()
    try{
      await unlockKeys(envelope,candidate,scope)
    }catch(error){
      guard()
      if(error.name==='OperationError') return false
      throw error
    }
    guard()
    return true
  }
  async function snapshot({requireNoDrafts=false}={}){
    function read(){
      const tables=requireNoDrafts ? ['objects','drafts'] : 'objects'
      return transact(tables,'readonly',(table,on,done)=>{
        function collect(){
          const rows=[]
          on(table.openCursor(),cursor=>{
            if(!cursor) return done(rows)
            rows.push([cursor.key,cursor.value])
            cursor.continue()
          })
        }
        if(!requireNoDrafts) return collect()
        on(table.transaction.objectStore('drafts').count(),count=>{
          if(count) throw Object.assign(Error('Enregistrez les brouillons avant la sauvegarde.'),
            {status:409,code:'DRAFTS_PRESENT'})
          collect()
        })
      })
    }
    // Include pending draft encryption in the local ordering before checking IndexedDB.
    return requireNoDrafts ? ordered(read) : read()
  }
  async function install(rows){
    check(Array.isArray(rows))
    const copy=rows.map(([path,{bytes,etag}])=>{
      check(bytes instanceof Uint8Array && typeof etag==='string' && etag.trim() && etag!=='*')
      validate(path,bytes)
      return [path,{bytes:new Uint8Array(bytes),etag}]
    })
    return transact(['objects','drafts'],'readwrite',(table,on)=>{
      on(table.count(),count=>{
        check(count===0)
        on(table.transaction.objectStore('drafts').count(),drafts=>{
          check(drafts===0)
          for(const [path,row] of copy) table.add(row,path)
        })
      })
    })
  }
  return {get key(){guard(); return key},space,store,saveDraft,readDraft,clearDraft,close,snapshot,install,isProfilePassword}
}
