// The authenticated Drive remains the source. Only explicit export creates a Drive file.
import {randomId,sha256} from '../crypto.js'
import {writeDriveTransfer} from './drive-transfer.js'
import {packArchive} from './archive.js'
import {openDocuments} from './documents.js'
import {openLocal} from './local.js'
import {decodeText} from './text.js'

export function eligible(session,entry){
  return session?.access==='owner' && !session.locked && entry?.folder===false &&
    typeof entry.id==='string' && entry.id.length>0 &&
    typeof entry.name==='string' && /\.(txt|md)$/i.test(entry.name) &&
    Number.isSafeInteger(entry.size) && entry.size>=0 && entry.size<=2*1024*1024
}

function check(ok){
  if(!ok) throw Error('Copie documentaire indisponible.')
}
function published(result){
  if(result.status!=='published') throw Object.assign(
    Error('Conflit de versions. Rouvrez la copie et vérifiez le brouillon.'),{status:409})
}
function snapshot(bytes){
  decodeText(bytes)
  return new Uint8Array(bytes)
}

export async function openCopy({session,entry,password,signal,isCurrent}){
  const controller=new AbortController()
  const signals=[signal,session?.signal].filter(Boolean)
  let local,docs,id,parent,confirmed,queue=Promise.resolve()
  function close(){
    for(const source of signals) source.removeEventListener('abort',close)
    controller.abort()
    docs?.lock()
    local?.close()
  }
  function guard(){
    if(controller.signal.aborted || signals.some(source=>source.aborted) ||
       session?.access!=='owner' || session.locked || !isCurrent()){
      close()
      throw new DOMException('Copie verrouillée.','AbortError')
    }
  }
  function source(){
    guard()
    const file=session.catalogEntry(entry.id)
    check(eligible(session,file) && file.id===entry.id)
    return file
  }
  function ordered(operation){
    const result=queue.then(async()=>{
      guard()
      const value=await operation()
      guard()
      return value
    })
    queue=result.catch(()=>{})
    return result
  }

  async function findOrCreate(){
    guard()
    const heads=await docs.list()
    guard()
    for(const head of heads){
      const doc=await docs.read(head.id)
      guard()
      if(doc.folder===entry.id){
        check(!doc.deleted && !id)
        id=doc.id
      }
    }
    if(id) return
    const file=source()
    const blob=await session.read(file.id)
    guard()
    check(blob.size===file.size)
    const bytes=new Uint8Array(await blob.arrayBuffer())
    guard()
    decodeText(bytes)
    const result=await docs.create({name:file.name,format:file.name.split('.').pop().toLowerCase(),
      folder:file.id,bytes})
    guard()
    published(result)
    id=result.id
  }

  async function read(){
    guard()
    const doc=await docs.read(id)
    guard()
    check(!doc.deleted && doc.folder===entry.id)
    const draft=await local.readDraft(id)
    guard()
    confirmed=doc.revision
    parent=draft?.parent ?? confirmed
    return {bytes:draft?.bytes ?? doc.bytes,draft:!!draft,name:doc.name,revision:parent}
  }
  async function finish(result){
    guard()
    published(result)
    await local.clearDraft(id)
    guard()
    return read()
  }
  async function saveDraft(bytes){
    const copy=snapshot(bytes)
    return ordered(()=>local.saveDraft(id,parent,copy))
  }
  async function save(bytes){
    const copy=snapshot(bytes)
    return ordered(async()=>{
      // Keep the draft if the current head has advanced in another tab.
      await local.saveDraft(id,parent,copy)
      guard()
      return finish(await docs.update(id,parent,{bytes:copy}))
    })
  }
  async function restore(revision){
    return ordered(async()=>{
      const versions=await docs.history(id)
      guard()
      check(versions.includes(revision))
      return finish(await docs.restore(id,confirmed,revision))
    })
  }
  async function transfer(revision,secret){
    async function noDraft(){
      const draft=await local.readDraft(id)
      guard()
      if(draft) throw Error('Enregistrez le brouillon avant le transfert.')
    }
    try{
      return await ordered(async()=>{
        source()
        check(typeof secret==='string' && secret.length<=4096 && Array.from(secret).length>=12)
        await noDraft()
        const same=await local.isProfilePassword(secret)
        guard()
        if(same) throw Error('Choisissez un mot de passe différent de celui du profil local.')
        const versions=await docs.history(id)
        guard()
        if(!versions.includes(revision)) throw Error('Sélectionnez une version confirmée.')
        const doc=await docs.read(id,revision)
        guard()
        check(doc.revision===revision && !doc.deleted && doc.folder===entry.id)
        const file=await writeDriveTransfer({name:doc.name,format:doc.format,revision,bytes:doc.bytes},secret,guard)
        guard()
        await noDraft()
        source()
        return file
      })
    }finally{secret=null}
  }
  async function backup(archivePassword){
    try{
      return await ordered(async()=>{
        const same=await local.isProfilePassword(archivePassword)
        guard()
        if(same) throw Error('Choisissez un mot de passe différent de celui du profil local.')
        // Check the entire partition for drafts in the snapshot transaction,
        // without changing the standalone editor's archive policy.
        const archive=await packArchive({
          get key(){ guard(); return local.key },
          space:local.space,
          snapshot:()=>local.snapshot({requireNoDrafts:true})
        },archivePassword)
        guard()
        return archive
      })
    }finally{ archivePassword=null }
  }
  async function exportToDrive(bytes){
    const copy=snapshot(bytes)
    return ordered(async()=>{
      const file=source()
      const extension=file.name.slice(file.name.lastIndexOf('.'))
      const name='Copie-'+randomId().slice(0,24)+extension
      const folder=session.folderView(file.parent)
      check(folder.parent===file.parent && name!==file.name &&
        !folder.entries.some(item=>item.name.normalize('NFC').toLowerCase()===name.toLowerCase()))
      await session.upload(file.parent,[new File([copy],name,{type:'text/plain'})],()=>{},
        {signal:controller.signal,wait:guard})
      guard()
      return name
    })
  }

  try{
    for(const source of signals) source.addEventListener('abort',close,{once:true})
    guard()
    check(eligible(session,entry) && typeof session.id==='string' && session.id.length>0)
    entry={id:entry.id}
    source()
    const fingerprint=await session.localFingerprint()
    guard()
    check(typeof session.connectionId==='string' && session.connectionId.length>0 &&
      typeof fingerprint==='string' && fingerprint.length>0)
    const partition=await sha256(JSON.stringify(
      ['drive-copy-v1',session.version,session.id,session.connectionId,fingerprint]))
    guard()
    local=await openLocal(password,partition,guard)
    password=null
    guard()
    docs=openDocuments(local)
    // Serialize the first import across tabs without using a filename as a lock name.
    await navigator.locks.request('guuu.drive-copy.'+partition,{signal:controller.signal},findOrCreate)
    guard()
    await read()
    guard()
    return {read:()=>ordered(read),saveDraft,save,history:()=>ordered(()=>docs.history(id)),
      restore,exportToDrive,backup,transfer,close}
  }catch(error){ close(); throw error }
}
