import {profile} from './profiles.js'
import {validMedia} from './metadata.js'

export class BackupError extends Error {}
function check(ok,message='Contenu de sauvegarde invalide.') {
  if(!ok) throw new BackupError(message)
}
const identifier = id => typeof id==='string' && /^[a-f0-9]{64}$/.test(id)
const time = n => Number.isSafeInteger(n) && n>=0 && n<=8640000000000000
const text = (value,max) => typeof value==='string' && value.length<=max && !/[\x00-\x1f\x7f]/.test(value)
const name = value => text(value,255) && value.trim() && !/[\\/]/.test(value) && value!=='.' && value!=='..'
function fields(object,names) {
  check(object && Object.getPrototypeOf(object)===Object.prototype &&
    Object.keys(object).length===names.length && names.every(key=>Object.hasOwn(object,key)))
}

function contents(manifest,large,maxEntries=100000) {
  fields(manifest,['entries','preferences','playlists','history'])
  const {entries,preferences,playlists,history}=manifest
  check(Array.isArray(entries) && entries.length<=(large?maxEntries:5000),large?'La sauvegarde accepte '+maxEntries+' éléments au maximum.':'La sauvegarde accepte 5 000 éléments au maximum.')
  fields(preferences,['theme','audio','subtitle'])
  check(['','light','dark'].includes(preferences.theme) && text(preferences.audio,64) && text(preferences.subtitle,64))
  const files=new Set(), folders=new Map([['',0]])
  let total=0
  for(const entry of entries) {
    const keys=['id','name','size','type','folder','parent','modified','tags','favorite','resume']
    if(entry?.media!==undefined) keys.push('media')
    fields(entry,keys)
    const {id,parent,size,folder,media,tags}=entry
    check(identifier(id) && !files.has(id) && !folders.has(id) && name(entry.name))
    check(folders.has(parent) && folders.get(parent)<64 && time(entry.modified))
    check(typeof folder==='boolean' && Number.isSafeInteger(size) && size>=0 && text(entry.type,255))
    check(typeof entry.favorite==='boolean' && Number.isFinite(entry.resume) && entry.resume>=0)
    check(Array.isArray(tags) && tags.length<=32 && tags.every(tag=>typeof tag==='string' && tag.length<=64 && tag.trim()))
    if(folder) {
      check(size===0 && entry.type==='' && media===undefined && !entry.resume)
      folders.set(id,folders.get(parent)+1)
    } else {
      check(media===undefined || validMedia(media))
      files.add(id)
      total+=size
      check(Number.isSafeInteger(total))
      check(large?size<=2*1024**4:total<=256*1024**2,large?'Fichier de plus de 2 Tio.':'La sauvegarde accepte 256 Mio de fichiers au maximum.')
    }
  }
  check(Array.isArray(playlists) && Array.isArray(history) && history.length<=files.size)
  const lists=new Set(), played=new Set()
  for(const list of playlists) {
    fields(list,['name','ids'])
    check(name(list.name) && !lists.has(list.name) && Array.isArray(list.ids) && list.ids.length>0)
    check(new Set(list.ids).size===list.ids.length && list.ids.every(id=>files.has(id)))
    lists.add(list.name)
  }
  for(const item of history) {
    fields(item,['id','at'])
    check(files.has(item.id) && !played.has(item.id) && time(item.at))
    played.add(item.id)
  }
}

export function validateManifest(manifest) {
  contents(manifest,false)
}

export function validateVault(manifest,{limit=100000}={}) {
  fields(manifest,['entries','preferences','playlists','history','profiles'])
  const {profiles,...index}=manifest
  contents(index,true,limit)
  check(Array.isArray(profiles) && profiles.length<=limit)
  const ids=new Set()
  for (const item of profiles) {
    fields(item,['id','label','url','username','region',...(Object.hasOwn(item,'reference')?['reference']:[])])
    const {id,...value}=item
    check(identifier(id) && !ids.has(id))
    const normalized=profile(value)
    check(Object.keys(value).every(key=>value[key]===normalized[key]))
    ids.add(id)
  }
  const dated=new Set(index.history.map(item=>item.id))
  let count=ids.size+Object.values(index.preferences).filter(Boolean).length
  for (const item of index.entries)
    count+=1+Number(!!item.tags.length)+Number(item.favorite)+Number(!!item.resume||dated.has(item.id))
  for (const list of index.playlists) count+=list.ids.length
  check(count>0 && count<=limit,'La restauration doit produire entre 1 et '+limit+' événements.')
}
