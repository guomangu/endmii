import {shopQuery,shopResults} from './catalog-shop.js'

const releaseId=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const limit=512*1024

// The legacy endpoint can label a JSON response as JavaScript. Never evaluate
// it or accept a JSONP callback, even when the response has that MIME type.
async function readJson(response,signal){
  const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if(!response.ok || !response.body || !['application/json','text/javascript'].includes(mime) ||
    Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel().catch(()=>{})
    throw new Error('Réponse non prise en charge.')
  }
  const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true})
  let bytes=0, text=''
  try{
    while(true){
      signal.throwIfAborted()
      const {done,value}=await reader.read()
      if(done) break
      bytes+=value.byteLength
      if(bytes>limit) throw new Error('Réponse trop longue.')
      text+=decoder.decode(value,{stream:true})
    }
    signal.throwIfAborted()
    return JSON.parse(text+decoder.decode())
  }finally{await reader.cancel().catch(()=>{})}
}

function append(parent,tag,text){
  const node=document.createElement(tag)
  node.textContent=text
  parent.append(node)
  return node
}
function link(parent,label,href){
  const a=append(parent,'a',label)
  a.href=href
  a.target='_blank'
  a.rel='noopener noreferrer'
  a.referrerPolicy='no-referrer'
  a.setAttribute('aria-label',label+' · nouvel onglet')
}
function button(parent,label,action){
  const b=append(parent,'button',label)
  b.type='button'
  b.onclick=action
  return b
}
function covers(parent,item){
  const info=item.coverArt
  const flag=value=>value===true?'oui':value===false?'non':'inconnu'
  const facts=[]
  if(Number.isSafeInteger(info?.count) && info.count>=0) facts.push(info.count+' image(s)')
  if(typeof info?.front==='boolean'||typeof info?.back==='boolean'){
    facts.push('Recto · '+flag(info.front),'Verso · '+flag(info.back))
  }
  append(parent,'p','Cover Art Archive · '+(facts.join(' · ')||'Disponibilité inconnue'))
  append(parent,'small','Source · notice MusicBrainz. Le lien ouvre un site externe. Les droits varient selon les images.')
  link(parent,'Voir les pochettes sur MusicBrainz','https://musicbrainz.org/release/'+item.id+'/cover-art')
}

export function shopPanel(parent,{kind,title,existing,enabled,request,allowed,signal}){
  if(signal.aborted || !allowed()) return ()=>{}
  const root=append(parent,'div','')
  root.className='mc-shop'
  let active,cover,disposed=false
  function dispose(){
    disposed=true
    cover?.abort()
    active?.abort()
    root.remove()
    signal.removeEventListener('abort',dispose)
  }
  signal.addEventListener('abort',dispose,{once:true})
  if(enabled('coverart') && kind==='music' && existing?.provider==='MusicBrainz' &&
     typeof existing.id==='string' && releaseId.test(existing.id)){
    covers(root,existing)
    if(typeof globalThis.guuuCoverIndex==='function'){
      const releaseId=existing.id
      const section=append(root,'details','')
      append(section,'summary','Vérifier la disponibilité auprès de Cover Art Archive')
      append(section,'p','Le service et Internet Archive recevront votre IP et l’identifiant public '+releaseId+
        '. Jusqu’à trois appels, redirections comprises. Aucune image téléchargée.')
      const status=append(section,'p','')
      status.setAttribute('role','status')
      const run=button(section,'Autoriser la consultation de l’index',async()=>{
        const ctrl=cover=new AbortController()
        const live=()=>!disposed&&section.open&&!ctrl.signal.aborted&&!signal.aborted&&root.isConnected&&allowed()&&enabled('coverart')
        if(!live()) return
        run.disabled=true
        status.textContent='Consultation en cours…'
        try{
          const res=await request({provider:'coverart',kind,releaseId,operation:'details',interactiveOnly:true,
            url:'https://coverartarchive.org/release/'+releaseId,signal:ctrl.signal,allowed:live})
          if(!live()) return
          if(res.status===404){status.textContent='Aucun index pour cette édition.';return}
          if(!res.ok) throw Error()
          const {count,front,back}=await res.json()
          if(live()) status.textContent='Images approuvées · '+count+' · Recto · '+(front?'oui':'non')+' · Verso · '+(back?'oui':'non')
        }catch(e){
          if(live()) status.textContent=e.code==='budget'?'Budget insuffisant.':'Index indisponible.'
        }finally{if(cover===ctrl) run.disabled=false}
      })
      section.ontoggle=()=>{
        if(!section.open){cover?.abort();status.textContent='';run.disabled=false}
      }
    }
  }
  if(!enabled('itunes') || !['music','film','series','audiobook'].includes(kind)) return dispose
  let url
  try{url=shopQuery(kind,title)}catch{return dispose}
  if(!url) return dispose
  const box=append(root,'section','')
  box.setAttribute('aria-label','iTunes France')
  const valid=()=>!disposed && !signal.aborted && root.isConnected && enabled('itunes') && allowed()
  function reset(){
    active?.abort()
    active=undefined
    box.replaceChildren()
    const launch=button(box,'Consulter iTunes France',consent)
    if(root.isConnected) launch.focus({preventScroll:true})
  }
  function consent(){
    if(!valid()) return dispose()
    box.replaceChildren()
    append(box,'p','Apple recevra le titre « '+title+' » et votre adresse IP. Les résultats restent visibles ici sans être enregistrés. Arrêter la recherche ne rappelle pas les données envoyées.')
    const confirm=button(box,'Autoriser cette recherche iTunes',async()=>{
      if(!valid()) return dispose()
      confirm.remove()
      const controller=active=new AbortController()
      const live=()=>active===controller && !controller.signal.aborted && valid()
      status.textContent='Recherche en cours…'
      stop.focus({preventScroll:true})
      try{
        const response=await request({provider:'itunes',url,kind,operation:'search',
          interactiveOnly:true,signal:controller.signal,allowed:live})
        const results=shopResults(await readJson(response,controller.signal),kind)
        if(!live()) return
        status.textContent=results.length?'Résultats iTunes France · liens externes':'Aucun résultat compatible.'
        for(const item of results.slice(0,5)) link(box,item.name,item.href)
      }catch(error){
        if(live()) status.textContent=error.code==='budget'?'Budget épuisé.':'Consultation indisponible. Réessayez plus tard.'
      }
    })
    const stop=button(box,'Arrêter et effacer',reset)
    const status=append(box,'p','')
    status.setAttribute('role','status')
    confirm.focus({preventScroll:true})
  }
  button(box,'Consulter iTunes France',consent)
  return dispose
}
