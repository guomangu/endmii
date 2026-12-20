// The store is a destination for an explicit lookup, not an artwork or
// metadata source. Keep no affiliate parameters, excerpts or promotional URLs.
const products={
  music:{media:'music',entity:'album',path:'album',host:'music.apple.com'},
  film:{media:'movie',entity:'movie',path:'movie',host:'tv.apple.com'},
  series:{media:'tvShow',entity:'tvSeason',path:'tv-season',host:'tv.apple.com'},
  audiobook:{media:'audiobook',entity:'audiobook',path:'audiobook',host:'books.apple.com'}
}
const invalid=code=>Object.assign(new Error(code),{code})
const controls=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/

export function shopQuery(kind,title){
  if(!Object.hasOwn(products,kind)) throw invalid('invalid')
  if(typeof title!=='string'||title.length>120||controls.test(title)) throw invalid('title')
  const term=title.normalize('NFC').trim().replace(/ +/g,' ')
  if(!/^[\p{L}\p{M}\p{N} .’'&(),!?+-]+$/u.test(term)||
     !(/\p{L}/u.test(term)||/^\d{4}$/.test(term))||
     /(?:\.\.|\w\.\w{2,}|^[a-f0-9-]{24,}$|^(?:download|track|img|video) *\d*$)/i.test(term)) throw invalid('title')
  const {media,entity}=products[kind]
  return 'https://itunes.apple.com/search?'+new URLSearchParams({term,media,entity,country:'FR',limit:'5'})
}

export function verifyShopUrl(url,kind){
  if(typeof url!=='string'||url.length>2048) return false
  try{return url===shopQuery(kind,new URL(url).searchParams.get('term'))}
  catch{return false}
}

function destination(value,product){
  if(typeof value!=='string'||value.length>2048||controls.test(value)) return
  const path=value.split(/[?#]/,1)[0]
  // Match before URL parsing so dot segments and backslashes cannot be
  // silently normalized into a permitted storefront route.
  const match=/^https:\/\/([a-z.]+)\/fr\/([a-z-]+)\/(?:([^/]+)\/)?([^/]+)$/.exec(path)
  if(!match) return
  const [,host,route,slug,id]=match
  if(host!==product.host&&host!=='itunes.apple.com') return
  if(route!==product.path&&!(host==='tv.apple.com'&&product.entity==='tvSeason'&&['show','season'].includes(route))) return
  if(slug){
    try{
      const decoded=decodeURIComponent(slug)
      if(!/^[\p{L}\p{M}\p{N}._()’'& -]{1,256}$/u.test(decoded)||/^\.+$/.test(decoded)) return
    }catch{return}
  }
  if(host==='tv.apple.com'){
    if(!/^umc\.(?:cmc|cse)\.[a-z0-9]{6,80}$/i.test(id)) return
  }else if(!/^(?:id)?[1-9]\d{0,15}$/.test(id)) return
  return new URL(path).href
}

export function shopResults(data,kind){
  if(!Object.hasOwn(products,kind)||!Array.isArray(data?.results)) return []
  const results=[],seen=new Set()
  for(const entry of data.results.slice(0,5)){
    if(!entry||typeof entry!=='object') continue
    if(kind==='film'&&entry.kind!=null&&entry.kind!=='feature-movie') continue
    if(kind==='music'&&entry.collectionType!=null&&entry.collectionType!=='Album') continue
    if(kind==='series'&&entry.collectionType!=null&&entry.collectionType!=='TV Season') continue
    if(kind==='audiobook'&&entry.wrapperType!=null&&entry.wrapperType!=='audiobook') continue
    const name=kind==='film'?entry.trackName:entry.collectionName
    if(typeof name!=='string'||name.length>240||!name.trim()||controls.test(name)||/[<>]/.test(name)) continue
    const href=destination(kind==='film'?entry.trackViewUrl:entry.collectionViewUrl,products[kind])
    if(!href||seen.has(href)) continue
    seen.add(href)
    results.push({name:name.trim().normalize('NFC'),href})
  }
  return results
}
