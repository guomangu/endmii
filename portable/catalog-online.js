import {additionalPanel,additionalCreditUrl} from './catalog-additional.js'
import {enabled,onlineRequest,cachedEntities} from './catalog-transport.js'
export {onlineStats,configureOnline,purgeOnline,readKnownEpisodes,onlineRequest} from './catalog-transport.js'
import {commonsFile,commonsPreview,wikiSearchRows,wikiId,seriesDetails,entityDetails,related} from './catalog-editorial.js'
// One explicit query per consent. No dependency on the Drive or its credentials.
const messages = {
  storage:'Stockage indisponible. Reprenez après vérification de l’espace disponible.',
  budget:'Budget épuisé. Consultez le plan de la sélection.',

  title:'Titre insuffisant pour une recherche.',
  denied:'Accès refusé par le fournisseur.',
  limit:'Limite de requêtes atteinte. Réessayez plus tard.',
  invalid:'Réponse éditoriale invalide.',
  network:'Service indisponible. Réessayez plus tard.',
  cancelled:'Autorisation retirée.'
}
function failure(code){ return Object.assign(new Error(messages[code]),{code}) }
const posterPattern = /^https:\/\/static\.tvmaze\.com\/uploads\/images\/medium_portrait\/\d{1,8}\/\d{1,12}\.jpg$/
export function queryTitle(value){
  if(typeof value !== 'string' || value.length > 120) return ''
  const title=value.normalize('NFC').trim()
  if(!/^[\p{L}\p{M}\p{N} .’'&(),!?+-]+$/u.test(title) ||
    !/\p{L}/u.test(title) || /(?:\w\.\w{2,}|^[a-f0-9-]{24,}$|^(?:download|track|img|video) *\d*$)/i.test(title)) return ''
  return title
}
async function bounded(response,limit){
  if(!response.body || Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel()
    throw failure('invalid')
  }
  const reader=response.body.getReader(), chunks=[]
  let total=0
  for(;;){
    const {value,done}=await reader.read()
    if(done) return new Blob(chunks,{type:response.headers.get('content-type')})
    total+=value.byteLength
    if(total>limit){ await reader.cancel(); throw failure('invalid') }
    chunks.push(value)
  }
}
// Bound the decoded surface before passing the response to the browser.
export function validJpeg(bytes){
  if(bytes[0]!==255 || bytes[1]!==216) return false
  let i=2
  while(i+9<bytes.length && bytes[i++]===255){
    const tag=bytes[i++], length=bytes[i]*256+bytes[i+1]
    if(length<2 || i+length>bytes.length) return false
    if([192,193,194].includes(tag)){
      const h=bytes[i+3]*256+bytes[i+4], w=bytes[i+5]*256+bytes[i+6]
      return length>=8 && h>0 && h<=1200 && w>0 && w<=800
    }
    if(tag===218) return false
    i+=length
  }
  return false
}
const wikidata='https://www.wikidata.org/w/api.php'
function wikiCandidates(raw,kind){
  const rows=wikiSearchRows(raw?.search)
  if(!rows||raw.error||raw.errors) throw failure('invalid')
  const expected=kind==='artist'?/musicien|artiste|chanteu|groupe|composit|music|singer|band|rapper|rappeu|auteur|interprète/i:kind==='music'?/\b(?:album|compilation|ep|mixtape)\b/i:/\b(?:film|movie|long métrage|court métrage)\b/i
  const items=[]
  for(const entry of rows){
    if(typeof entry.description!=='string'||!expected.test(entry.description)) continue
    const summary=entry.description.slice(0,600)
    items.push({id:entry.id,name:entry.label,...(kind==='film'&&entry.match?.text?{matchedTitle:entry.match.text}:{}),summary,year:summary.match(/\b(?:19|20)\d{2}\b/)?.[0]||''})
  }
  return items
}
export function creditUrl(item){
  if(item?.provider==='Wikidata' && wikiId(item.id)) return 'https://www.wikidata.org/wiki/'+item.id
  if(item?.provider==='TVmaze' && Number.isSafeInteger(item.id) && item.id>0) return 'https://www.tvmaze.com/shows/'+item.id
  return additionalCreditUrl(item)
}
function candidates(raw){
  if(!Array.isArray(raw) || raw.length>50) throw failure('invalid')
  return raw.map(({show})=>{
    if(!Number.isSafeInteger(show?.id)||show.id<1||typeof show.name!=='string'||!show.name.trim()||show.name.length>240)
      throw failure('invalid')
    return {...seriesDetails(show),name:show.name,id:show.id,year:/^\d{4}-/.test(show.premiered)?show.premiered.slice(0,4):'',
      summary:typeof show.summary==='string'?show.summary.slice(0,2000).replace(/<[^>]*>/g,'').slice(0,600):'',
      poster:posterPattern.test(show.image?.medium)?show.image.medium:null}
  })
}
function delay(ms,signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},ms)
    function cancel(){clearTimeout(timer);reject(failure('cancelled'))}
    signal.addEventListener('abort',cancel,{once:true})
  })
}
const clocks=new Map()
// Retry-After applies to the origin even if the user reopens a sheet.
// Retain no search terms or account data across panels.
const cooldowns=new WeakMap()
function wikiUrl(ids,claims,legacy=false){
  const params=new URLSearchParams({action:'wbgetentities',ids:ids.join('|'),languages:legacy?'fr|en':'fr|en|mul',
    props:(claims?'claims|':'')+'labels|descriptions',format:'json',origin:'*'})
  return wikidata+'?'+params
}
// Rebuild only from unexpired responses for this profile. A missing page
// never becomes an implicit permission to contact Wikidata.
export async function localDetails(session,item,allowed){
  if(item?.provider!=='Wikidata' || !wikiId(item.id)) return
  const read=async(ids,claims)=>await cachedEntities(session,wikiUrl(ids,claims),allowed) ??
    await cachedEntities(session,wikiUrl(ids,claims,true),allowed)
  const root=(await read([item.id],true))?.[item.id]
  if(root?.id!==item.id) return
  const ids=related(root)
  if(!ids.length) return
  let records=await read(ids,false)
  const old=related(root,true)
  if(!records && old.length && old.join()!==ids.join())
    records=await read(old,false)
  if(records && allowed()) return entityDetails(root,records)
}
// A mock transport is injectable in tests. Production callers must supply
// the configured session adapter, so a missing policy cannot fall back to fetch.
export function provider(request=()=>Promise.reject(failure('denied')),wait=delay,managed=false){
  let transient=false, validUntil=Infinity
  const control=new AbortController(), {signal}=control, pending=new Map(), cache=new Map()
  const denied=new Set(), retryAt=cooldowns.get(request) || new Map()
  cooldowns.set(request,retryAt)
  let tail=Promise.resolve()
  async function load(url,image,kind){
    const wiki=url.startsWith(wikidata+'?')||kind==='commons'
    const origin=new URL(url).origin
    const headers=wiki?{'Api-User-Agent':'Endmii/0.1 (https://github.com/guomangu/endmii)'}:{}
    for(let i=0;i<(managed?1:3);i++){
      signal.throwIfAborted()
      if(denied.has(origin)) throw failure('denied')
      if(retryAt.get(origin)>Date.now()) throw Object.assign(failure('limit'),{retryAt:retryAt.get(origin)})
      const slot=Math.max(Date.now(),clocks.get(origin)||0)
      if(!managed&&wait===delay) clocks.set(origin,slot+(wiki?1100:550))
      if(!managed) await wait(slot-Date.now(),signal)
      signal.throwIfAborted()
      if(retryAt.get(origin)>Date.now()) throw Object.assign(failure('limit'),{retryAt:retryAt.get(origin)})
      const abort=new AbortController(), timer=managed?null:setTimeout(()=>abort.abort(),9000)
      const stop=()=>abort.abort()
      signal.addEventListener('abort',stop,{once:true})
      try{
        const res=await request(url,{headers,signal:abort.signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'},{
          provider:url.startsWith(wikidata+'?')?'wikidata':origin.endsWith('.wikimedia.org')?'commons':'tvmaze',
          operation:image?'image':kind==='details'||kind==='entities'||kind==='commons'?'details':'search',kind,image
        })
        const deadline=res.headers.get('x-guuu-valid-until')
        if(managed&&deadline&&Number.isSafeInteger(Number(deadline))) validUntil=Math.min(validUntil,Number(deadline))
        const maxAge=/\bmax-age\s*=\s*"?([0-9]+)/i.exec(res.headers.get('cache-control')||'')
        const expires=Date.parse(res.headers.get('expires'))
        if(maxAge) validUntil=Math.min(validUntil,Date.now()+1000*Math.max(0,Number(maxAge[1])-Number(res.headers.get('age')||0)))
        else if(Number.isFinite(expires)) validUntil=Math.min(validUntil,expires)
        if(/(?:no-store|no-cache)/i.test(res.headers.get('cache-control')||'')) transient=true
        signal.throwIfAborted()
        if([401,403].includes(res.status)){denied.add(origin);throw failure('denied')}
        if(res.status===429){
          const value=res.headers.get('Retry-After')
          const ms=value && /^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-Date.now()
          retryAt.set(origin,Date.now()+Math.max(1000,ms||60000))
          throw Object.assign(failure('limit'),{retryAt:retryAt.get(origin)})
        }
        if(res.status>=500) throw failure('network')
        const type=res.headers.get('content-type')?.split(';')[0]
        if(!res.ok || type!==(image?'image/jpeg':'application/json')) throw failure('invalid')
        const blob=await bounded(res,image?512000:kind==='details'||kind==='entities'?3000000:1000000)
        signal.throwIfAborted()
        if(image){
          if(!validJpeg(new Uint8Array(await blob.arrayBuffer()))) throw failure('invalid')
          return blob
        }
        try{
          const payload=JSON.parse(await blob.text())
          if(wiki&&['maxlag','ratelimited'].includes(payload?.error?.code)){
            const at=Date.now()+60000
            retryAt.set(origin,at)
            throw Object.assign(failure('limit'),{retryAt:at})
          }
          if(wiki&&(payload?.error||payload?.errors)) throw failure('invalid')
          if(kind==='commons'){
            const url=commonsPreview(payload)
            if(!url) throw failure('invalid')
            return {url}
          }
          if(kind==='entities'){
            if(!payload?.entities||typeof payload.entities!=='object'||Array.isArray(payload.entities)) throw failure('invalid')
            return payload.entities
          }
          if(kind==='details') return candidates([{show:payload}])[0]
          return wiki?wikiCandidates(payload,kind):candidates(payload)
        }catch(error){if(error.code==='limit') throw error;throw failure('invalid')}
      }catch(error){
        if(signal.aborted) throw failure('cancelled')
        if(Object.hasOwn(messages,error.code)&&error.code!=='network') throw error
        if(managed&&error.code==='network') throw error
        if(managed||i===2) throw failure('network')
      }finally{clearTimeout(timer);signal.removeEventListener('abort',stop)}
      await wait(5000*2**i*(1+Math.random()/5),signal)
    }
  }
  function queue(url,image=false,kind='series'){
    const key=kind+'|'+url
    if(signal.aborted) return Promise.reject(failure('cancelled'))
    const hit=cache.get(key)
    if(hit?.expires>Date.now()) return Promise.resolve(hit.data)
    if(pending.has(key)) return pending.get(key)
    const result=tail.then(()=>load(url,image,kind)).catch(error=>{
      if(error.code==='invalid'&&url.startsWith(wikidata+'?')){
        error.stage=kind!=='entities'?'invalidSearch':
          new URL(url).searchParams.get('props')?.includes('claims')?'invalidEntity':'invalidLabels'
      }
      throw error
    }).then(data=>{
      if(signal.aborted) throw failure('cancelled')
      if(transient||managed) return data
      if(cache.size>=12) cache.delete(cache.keys().next().value)
      cache.set(key,{data,expires:Math.min(validUntil,Date.now()+(data.length===0?60000:900000))})
      return data
    }).finally(()=>pending.delete(key))
    pending.set(key,result)
    tail=result.catch(()=>{})
    return result
  }
  return {
    canSave:()=>!transient,
    validUntil:()=>validUntil,
    search(title,kind='series',{all=false}={}){
      const select=promise=>all?promise:promise.then(items=>items.slice(0,5))
      const q=queryTitle(title)
      if(!q) return Promise.reject(failure('title'))
      if(['film','music','artist'].includes(kind)){
        const params=new URLSearchParams({action:'wbsearchentities',language:'fr',uselang:'fr',format:'json',origin:'*',limit:'20',search:q})
        return select(queue(wikidata+'?'+params,false,kind))
      }
      return select(queue('https://api.tvmaze.com/search/shows?q='+encodeURIComponent(q)))
    },
    async details(item,{allowPartialFilm=false}={}){
      if(!['TVmaze','Wikidata'].includes(item?.provider)||!creditUrl(item)) throw failure('invalid')
      if(item.provider==='TVmaze'){
        const data=await queue('https://api.tvmaze.com/shows/'+item.id+'?embed%5B%5D=episodes&embed%5B%5D=cast',false,'details')
        if(data.id!==item.id) throw failure('invalid')
        return data
      }
      const root=(await queue(wikiUrl([item.id],true),false,'entities'))[item.id]
      if(root?.id!==item.id) throw failure('invalid')
      const ids=related(root)
      let records={}
      if(ids.length){
        try{records=await queue(wikiUrl(ids,false),false,'entities')}
        catch(error){
          // The optional labels request did not leave this device. Keep
          // only a typed, dated film, still subject to caller verification.
          if(!allowPartialFilm||error.code!=='budget'||!error.groupOnly) throw error
          let primary
          try{primary=entityDetails(root)}catch{throw failure('invalid')}
          if(primary.verifiedType!=='film'||!primary.year) throw error
          return {...primary,coverage:'partial'}
        }
      }
      try{return entityDetails(root,records)}catch{throw failure('invalid')}
    },
    async illustration(id){
      if(!wikiId(id)) throw failure('invalid')
      const entry=(await queue(wikiUrl([id],true),false,'entities'))[id]
      const file=entry?.id===id?commonsFile(entry):undefined
      if(!file) throw failure('invalid')
      const params=new URLSearchParams({action:'query',prop:'imageinfo',titles:'File:'+file,
        iiprop:'url|extmetadata',iiextmetadatafilter:'LicenseShortName|Restrictions',
        iiurlwidth:'330',format:'json',formatversion:'2',origin:'*'})
      const {url}=await queue('https://commons.wikimedia.org/w/api.php?'+params,false,'commons')
      return queue(url,true)
    },
    episodeImage(url){return /^https:\/\/static\.tvmaze\.com\/uploads\/images\/medium_landscape\/\d{1,8}\/\d{1,12}\.jpg$/.test(url)?queue(url,true):Promise.reject(failure('invalid'))},
    poster(url){return posterPattern.test(url)?queue(url,true):Promise.reject(failure('invalid'))},
    close(){control.abort();cache.clear();pending.clear()}
  }
}

export function scopedProvider(session,{taskId,groupId,allowed,signal,deferred=false,onTransfer}){
  const api=provider((url,init,meta)=>onlineRequest(session,
    {...meta,url,taskId,groupId,allowed,signal,deferred,onTransfer},init),delay,true)
  const close=()=>api.close()
  signal?.addEventListener('abort',close,{once:true})
  return {...api,close(){
    signal?.removeEventListener('abort',close)
    close()
  }}
}

const active=new Set()
export function clearOnline(){for(const close of active) close()}
export function onlinePanel(host,title,signal,accept,kind='series',art,existing,context={}){
  const {session,taskId,groupId}=context
  if(!session||!taskId||!groupId) return
  const allowed=()=>host.isConnected&&!signal?.aborted&&(!art?.allowed||art.allowed())
  const permit=id=>enabled(session,id)
  const request=(spec,init={})=>onlineRequest(session,{...spec,taskId,groupId,
    allowed:()=>allowed()&&(!spec.allowed||spec.allowed())},init)
  const container=document.createElement('section')
  host.append(container)
  const tv=kind==='series', service=tv?'TVmaze':'Wikidata'
  const q=queryTitle(title)
  if(!q || signal?.aborted) return
  const add=(parent,tag,text)=>{
    const node=document.createElement(tag)
    node.textContent=text
    parent.append(node)
    return node
  }
  const button=(parent,text,action)=>{
    const node=add(parent,'button',text)
    node.type='button'
    node.onclick=action
    return node
  }
  const disposeExtra=additionalPanel(host,{title:q,kind,composer:context.composer,acceptComposer:context.acceptComposer,signal,accept,request,allowed,enabled:permit,existing})
  if(disposeExtra){
    const cleanup=()=>{active.delete(cleanup);disposeExtra()}
    active.add(cleanup)
  }
  if(kind==='audiobook') return
  if(!permit(tv?'tvmaze':'wikidata')){
    add(container,'small',service+' désactivé dans le plan.')
    return
  }
  let api,observer
  const urls=[]
  function close(){
    observer?.disconnect()
    signal?.removeEventListener('abort',close)
    active.delete(close)
    api?.close()
    for(const url of urls) URL.revokeObjectURL(url)
    container.replaceChildren()
  }
  const valid=()=>active.has(close)&&container.isConnected&&allowed()&&permit(tv?'tvmaze':'wikidata')
  function consent(){
    button(container,'Compléter en ligne',()=>{
      container.replaceChildren()
      add(container,'p',service+' recevra le titre « '+q+' » et votre adresse IP. '+(tv?'Les affiches sont facultatives. ':'')+'Les données envoyées ne peuvent pas être rappelées.')
      button(container,'Sur cet appareil',()=>{container.replaceChildren();consent()})
      button(container,'Autoriser cette recherche',()=>start())
      if(context.enqueue && context.ids?.length && ['series','film','music'].includes(kind) &&
        (!existing || existing.provider===service&&creditUrl(existing))){
        const saved=existing||undefined
        if(saved) add(container,'p','La reprise utilisera uniquement l’identifiant public '+saved.id+'.')
        add(container,'p','La reprise automatique reste autorisée 24 h sur cet appareil, y compris à la réouverture. Annulez-la dans Plan et suivi.')
        button(container,'Autoriser avec reprise automatique',async event=>{
          if(!allowed()) return
          const btn=event.currentTarget
          btn.disabled=true
          try{
            await context.enqueue({id:crypto.randomUUID(),ids:context.ids,taskId,groupId,kind,provider:tv?'tvmaze':'wikidata',term:saved?String(saved.id):q,saved})
            if(allowed()) container.replaceChildren(document.createTextNode('Recherche enregistrée dans Plan et suivi.'))
          }catch{
            if(allowed()){btn.disabled=false;add(container,'p','Reprise indisponible. Vérifiez le plan et les autorisations.')}
          }
        })
      }
      if(existing?.provider===service&&creditUrl(existing)) button(container,'Actualiser la fiche par son identifiant public',()=>start(existing))
    })
  }
  async function start(selected){
    if(signal?.aborted || !container.isConnected || (art?.allowed&&!art.allowed())) return
    container.replaceChildren()
    api=scopedProvider(session,{groupId,taskId,signal,allowed:valid})
    active.add(close)
    signal?.addEventListener('abort',close,{once:true})
    observer=new MutationObserver(()=>{if(!valid()) close()})
    observer.observe(document.body,{childList:true,subtree:true})
    button(container,'Retirer l’autorisation',()=>{close();consent()})
    const status=add(container,'p','Recherche…')
    status.setAttribute('role','status')
    try{
      const data=selected?[await api.details(selected)]:await api.search(q,kind)
      if(!valid()) return
      status.textContent=data.length?(tv?'Suggestions TVmaze · CC BY-SA':'Suggestions Wikidata · CC0'):'Aucun résultat compatible.'
      for(const item of data){
        const row=add(container,'article','')
        const link=add(row,'a',item.name+' '+(item.year||'')+' · '+service)
        link.href=creditUrl({provider:service,id:item.id})
        link.target='_blank'
        link.rel='noopener noreferrer'
        add(row,'p',item.summary)
        const extra=add(row,'p','')
        let enriched=!!selected
        function describe(){
          extra.textContent=[item.dates,item.country,item.genres?.join(', '),item.artist,item.saga,
            item.cast?.length?item.cast.length+' crédits':'',item.episodes?.length?item.episodes.length+' épisodes':''].filter(Boolean).join(' · ')
        }
        describe()
        if(!selected) button(row,'Compléter avec les crédits via les identifiants publics',async event=>{
          if(!valid()) return
          const btn=event.currentTarget
          btn.disabled=true
          try{
            const next=await api.details({...item,provider:service})
            if(!valid()) return
            for(const [k,v] of Object.entries(next)) if(v!=null && v!=='' && (!Array.isArray(v)||v.length)) item[k]=v
            enriched=true
            describe()
            btn.remove()
          }catch(error){
            if(valid()){extra.textContent=messages[error.code]||messages.network;btn.disabled=false;btn.textContent='Reprendre les échecs'}
          }
        })
        if(!api.canSave()) add(row,'small','Consultation temporaire uniquement. Cette réponse ne sera pas enregistrée.')
        if(accept&&api.canSave()) button(row,tv?'Associer cette fiche à la série':'Associer cette fiche',async event=>{
          if(!valid()) return
          if(!api.canSave()){status.textContent='Consultation temporaire uniquement.';return}
          const btn=event.currentTarget
          btn.disabled=true
          try{
            const previous=existing?.id===item.id && existing.provider===service?existing:{}
            const fields=Object.fromEntries(Object.entries(item).filter(([k,v])=>k!=='poster' && v!=null && v!=='' && (!Array.isArray(v)||v.length)))
            await accept({...previous,...fields,provider:service,selectedAt:Date.now(),enriched:enriched||!!previous.enriched})
          }catch{
            if(valid()){btn.disabled=false;status.textContent='Enregistrement impossible.'}
          }
        })
        if(item.poster||(!tv&&permit('commons'))) button(row,tv?'Charger cette affiche depuis TVmaze':'Chercher une image libre sur Wikimedia Commons',async event=>{
          if(!valid()) return
          const btn=event.currentTarget
          if(navigator.connection?.saveData&&!window.confirm('Le mode économie de données est actif. Charger cette affiche ?')) return
          btn.disabled=true
          try{
            const blob=await (tv?api.poster(item.poster):api.illustration(item.id))
            if(!valid()) return
            const img=new Image()
            img.src=URL.createObjectURL(blob)
            urls.push(img.src)
            await img.decode()
            if(!img.naturalWidth||img.naturalWidth>800||img.naturalHeight>1200) throw failure('invalid')
            img.alt=item.name
            img.width=160
            if(valid()){
              btn.replaceWith(img)
              if(art&&api.canSave()){
                const saved=await art.save({id:item.id,provider:service},blob,valid).catch(()=>false)
                if(valid()) add(row,'small',saved?'Affiche enregistrée sur cet appareil.':'Affiche disponible pour cette consultation.')
              }
            }
          }catch{if(valid()) btn.textContent='Affiche indisponible'}
        })
      }
    }catch(error){
      if(valid()){
        status.textContent=messages[error.code]||messages.network
        if(!['denied','cancelled'].includes(error.code)) button(container,'Reprendre les échecs',()=>{
          if(valid()){close();start(selected)}
        })
      }
    }
  }
  consent()
  return close
}
