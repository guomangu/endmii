import {unlockKeys} from '../crypto.js'
import {packArchive} from './archive.js'

const limit=128*1024*1024
function unchanged(ok){
  if(!ok) throw Object.assign(Error('Inventaire incomplet ou modifié. Actualisez puis réessayez.'),{status:409})
}

// Optimistic snapshot, not a transaction across the provider and IndexedDB.
// Include unpublished branches, deleted heads and complete orphan manifests.
export async function backupSync({space,key,wrapped,scope,store,drafts,guard},password){
  guard()
  let same=true
  try{
    await unlockKeys(wrapped,password,scope)
  }catch(error){
    guard()
    if(error.name!=='OperationError') throw error
    same=false
  }
  guard()
  if(same) throw Error('Choisissez un mot de passe différent de celui du profil.')
  const root='documents/v1/'+space+'/'
  async function inventory(){
    guard()
    // The qualified S3 adapter consumes every continuation token internally.
    const {keys,next}=await store.list(root)
    guard()
    unchanged(next===null && Array.isArray(keys) && keys.length<=4096*18)
    const sorted=[...keys].sort()
    let count=0
    for(const [i,path] of sorted.entries()){
      unchanged(path.startsWith(root) && path!==sorted[i-1])
      if(path.includes('/revisions/')) unchanged(++count<=4096)
    }
    return sorted
  }
  const paths=await inventory()
  guard()
  const ids=[...new Set(paths.map(path=>path.slice(root.length,root.length+64)))]
  await drafts.assertEmpty(ids)
  guard()
  const rows=[]
  let total=0
  for(const path of paths){
    guard()
    const row=await store.get(path)
    guard()
    unchanged(row?.etag && row.bytes instanceof Uint8Array)
    total+=row.bytes.length
    if(total>limit) throw Error('Sauvegarde limitée à 128 Mio.')
    rows.push([path,row])
  }
  const archive=await packArchive({
    space,get key(){ guard(); return key },
    snapshot(){ guard(); return rows }
  },password)
  guard()
  // Heads may advance while the archive is encrypted. Revalidate all objects,
  // then list again to catch new keys including branches without a head change.
  for(const [path,previous] of rows){
    guard()
    const current=await store.get(path)
    guard()
    unchanged(current?.etag===previous.etag && current.bytes.length===previous.bytes.length &&
      current.bytes.every((byte,i)=>byte===previous.bytes[i]))
  }
  const final=await inventory()
  guard()
  unchanged(final.length===paths.length && final.every((path,i)=>path===paths[i]))
  await drafts.assertEmpty(ids)
  guard()
  return archive
}
