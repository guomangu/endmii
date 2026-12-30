import {unlockKeys} from '../crypto.js'
import {packArchive} from './archive.js'

const limit=128*1024*1024
function unchanged(ok){
  if(!ok) throw Object.assign(Error('Inventaire incomplet ou modifié. Actualisez puis réessayez.'),{status:409})
}

// Optimistic snapshot, not a transaction across the provider and IndexedDB.
// Keep every manifest, including unpublished branches. Archive v1 refuses
// documents without a head rather than silently dropping complete revisions.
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
  // A failed upload may leave blocks before its manifest is committed. Keep
  // these paths in the final inventory comparison, but never fetch or erase them.
  const present=new Set(paths)
  const included=paths.filter(path=>{
    const block=/^([a-f0-9]{64})\/blocks\/([a-f0-9]{64})\/(?:[0-9]|1[0-5])$/.exec(path.slice(root.length))
    return !block || present.has(root+block[1]+'/revisions/'+block[2])
  })
  const ids=[...new Set(included.map(path=>path.slice(root.length,root.length+64)))]
  await drafts.assertEmpty(ids)
  guard()
  const rows=[]
  let total=0
  for(const path of included){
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
