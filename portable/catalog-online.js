// One explicit query per consent. No dependency on the Drive or its credentials.
const messages = {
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
  if(!Array.isArray(raw?.search)||raw.search.length>20) throw failure('invalid')
  const expected=kind==='music'?/\b(?:album|compilation|ep|mixtape)\b/i:/\b(?:film|movie|long métrage|court métrage)\b/i
  const items=[]
  for(const entry of raw.search){
    if(!/^Q[1-9]\d{0,14}$/.test(entry?.id)||typeof entry.label!=='string'||entry.label.length>240)
      throw failure('invalid')
    if(typeof entry.description!=='string'||!expected.test(entry.description)) continue
    const summary=entry.description.slice(0,600)
    items.push({id:entry.id,name:entry.label,summary,year:summary.match(/\b(?:19|20)\d{2}\b/)?.[0]||''})
    if(items.length===5) break
  }
  return items
}
export function creditUrl(item){
  if(item?.provider==='Wikidata' && /^Q[1-9]\d{0,14}$/.test(item.id)) return 'https://www.wikidata.org/wiki/'+item.id
  if(item?.provider==='TVmaze' && Number.isSafeInteger(item.id) && item.id>0) return 'https://www.tvmaze.com/shows/'+item.id
  return ''
}
function candidates(raw){
  if(!Array.isArray(raw) || raw.length>50) throw failure('invalid')
  return raw.slice(0,5).map(({show})=>{
    if(!Number.isSafeInteger(show?.id)||show.id<1||typeof show.name!=='string'||!show.name.trim()||show.name.length>240)
      throw failure('invalid')
    return {name:show.name,id:show.id,year:/^\d{4}-/.test(show.premiered)?show.premiered.slice(0,4):'',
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
let nextRequest=0
export function provider(request=fetch,wait=delay){
  const control=new AbortController(), {signal}=control, pending=new Map(), cache=new Map()
  let denied=false, retryAt=0, tail=Promise.resolve()
  async function load(url,image,kind){
    const wiki=url.startsWith(wikidata+'?')
    const headers=wiki?{'Api-User-Agent':'Endmii/0.1 (https://github.com/guomangu/endmii)'}:{}
    for(let i=0;i<4;i++){
      signal.throwIfAborted()
      if(denied) throw failure('denied')
      if(retryAt>Date.now()) throw failure('limit')
      await wait(Math.max(0,nextRequest-Date.now()),signal)
      signal.throwIfAborted()
      nextRequest=Date.now()+(wiki?1100:550)
      const abort=new AbortController(), timer=setTimeout(()=>abort.abort(),9000)
      const stop=()=>abort.abort()
      signal.addEventListener('abort',stop,{once:true})
      try{
        const res=await request(url,{headers,signal:abort.signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'})
        signal.throwIfAborted()
        if([401,403].includes(res.status)){denied=true;throw failure('denied')}
        if(res.status===429){
          const value=res.headers.get('Retry-After')
          const ms=value && /^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-Date.now()
          retryAt=Date.now()+Math.max(1000,ms||60000)
          throw failure('limit')
        }
        if(res.status>=500) throw failure('network')
        const type=res.headers.get('content-type')?.split(';')[0]
        if(!res.ok || type!==(image?'image/jpeg':'application/json')) throw failure('invalid')
        const blob=await bounded(res,image?512000:1000000)
        signal.throwIfAborted()
        if(image){
          if(!validJpeg(new Uint8Array(await blob.arrayBuffer()))) throw failure('invalid')
          return blob
        }
        try{
          const payload=JSON.parse(await blob.text())
          return wiki?wikiCandidates(payload,kind):candidates(payload)
        }catch{throw failure('invalid')}
      }catch(error){
        if(signal.aborted) throw failure('cancelled')
        if(Object.hasOwn(messages,error.code)&&error.code!=='network') throw error
        if(i===3) throw failure('network')
      }finally{clearTimeout(timer);signal.removeEventListener('abort',stop)}
      await wait(800*2**i+Math.random()*300,signal)
    }
  }
  function queue(url,image=false,kind='series'){
    const key=kind+'|'+url
    if(signal.aborted) return Promise.reject(failure('cancelled'))
    const hit=cache.get(key)
    if(hit?.expires>Date.now()) return Promise.resolve(hit.data)
    if(pending.has(key)) return pending.get(key)
    const result=tail.then(()=>load(url,image,kind)).then(data=>{
      if(signal.aborted) throw failure('cancelled')
      if(cache.size>=12) cache.delete(cache.keys().next().value)
      cache.set(key,{data,expires:Date.now()+(data.length===0?60000:900000)})
      return data
    }).finally(()=>pending.delete(key))
    pending.set(key,result)
    tail=result.catch(()=>{})
    return result
  }
  return {
    search(title,kind='series'){
      const q=queryTitle(title)
      if(!q) return Promise.reject(failure('title'))
      if(kind==='film'||kind==='music'){
        const params=new URLSearchParams({action:'wbsearchentities',language:'fr',uselang:'fr',format:'json',origin:'*',limit:'20',search:q})
        return queue(wikidata+'?'+params,false,kind)
      }
      return queue('https://api.tvmaze.com/search/shows?q='+encodeURIComponent(q))
    },
    poster(url){return posterPattern.test(url)?queue(url,true):Promise.reject(failure('invalid'))},
    close(){control.abort();cache.clear();pending.clear()}
  }
}

const active=new Set()
export function clearOnline(){for(const close of active) close()}
export function onlinePanel(container,title,signal,accept,kind='series'){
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
  const valid=()=>active.has(close)&&container.isConnected&&!signal?.aborted
  function consent(){
    button(container,'Compléter en ligne',()=>{
      container.replaceChildren()
      add(container,'p',service+' recevra le titre « '+q+' » et votre adresse IP. '+(tv?'Les affiches sont facultatives. ':'')+'Les données envoyées ne peuvent pas être rappelées.')
      button(container,'Sur cet appareil',()=>{container.replaceChildren();consent()})
      button(container,'Autoriser cette recherche',start)
    })
  }
  async function start(){
    container.replaceChildren()
    api=provider()
    active.add(close)
    signal?.addEventListener('abort',close,{once:true})
    observer=new MutationObserver(()=>{if(!valid()) close()})
    observer.observe(document.body,{childList:true,subtree:true})
    button(container,'Retirer l’autorisation',()=>{close();onlinePanel(container,q,signal,accept,kind)})
    const status=add(container,'p','Recherche…')
    status.setAttribute('role','status')
    try{
      const data=await api.search(q,kind)
      if(!valid()) return
      status.textContent=data.length?(tv?'Suggestions TVmaze · CC BY-SA':'Suggestions Wikidata · CC0'):'Aucun résultat compatible.'
      for(const item of data){
        const row=add(container,'article','')
        const link=add(row,'a',item.name+' '+item.year+' · '+service)
        link.href=creditUrl({provider:service,id:item.id})
        link.target='_blank'
        link.rel='noopener noreferrer'
        add(row,'p',item.summary)
        if(accept) button(row,tv?'Associer cette fiche à la série':'Associer cette fiche',async event=>{
          if(!valid()) return
          const btn=event.currentTarget
          btn.disabled=true
          try{
            const {id,name,year,summary}=item
            await accept({id,name,year,summary,provider:service,selectedAt:Date.now()})
          }catch{
            if(valid()){btn.disabled=false;status.textContent='Enregistrement impossible.'}
          }
        })
        if(item.poster) button(row,'Charger cette affiche depuis TVmaze',async event=>{
          const btn=event.currentTarget
          btn.disabled=true
          try{
            const blob=await api.poster(item.poster)
            if(!valid()) return
            const img=new Image()
            img.src=URL.createObjectURL(blob)
            urls.push(img.src)
            await img.decode()
            if(!img.naturalWidth||img.naturalWidth>800||img.naturalHeight>1200) throw failure('invalid')
            img.alt=item.name
            img.width=160
            if(valid()) btn.replaceWith(img)
          }catch{if(valid()) btn.textContent='Affiche indisponible'}
        })
      }
    }catch(error){if(valid()) status.textContent=messages[error.code]||messages.network}
  }
  consent()
  return close
}
