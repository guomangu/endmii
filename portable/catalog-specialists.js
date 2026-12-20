// Interactive lookups only. No path, opaque Drive identifier or artwork URL
// is accepted as an argument. Never infer a performer from a composer.
const mbid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const ark=/^cb[0-9]{8}[a-z0-9]$/
const book=/^OL[1-9]\d{0,12}W$/
const composer=/^[1-9]\d{0,7}$/
export const identifiedClient=()=>globalThis.guuuCatalogSegments===true &&
  /Endmii\/0\.1\.0 \(https:\/\/github\.com\/guomangu\/endmii\)/.test(globalThis.navigator?.userAgent||'')
export function additionalCreditUrl(item){
  if(typeof item?.id!=='string') return ''
  const id=item.id
  switch(item.provider){
    case 'BnF':return ark.test(id)?'https://catalogue.bnf.fr/ark:/12148/'+id:''
    case 'Open Library':return book.test(id)?'https://openlibrary.org/works/'+id:''
    case 'Open Opus':return composer.test(id)?'https://api.openopus.org/composer/list/ids/'+id+'.json':''
    case 'MusicBrainz':return mbid.test(id)?'https://musicbrainz.org/release/'+id:''
    default:return ''
  }
}
export function renderAdditionalCredit(parent,item){
  const href=additionalCreditUrl(item)
  if(!href) return
  const link=document.createElement('a')
  link.href=href
  link.rel='noopener noreferrer'
  link.target='_blank'
  const date=new Date(item.fetchedAt)
  link.textContent=item.provider+(item.provider==='BnF'?' · Bibliothèque nationale de France · Licence Ouverte':'')+
    (Number.isFinite(date.getTime())?' · '+date.toLocaleDateString('fr'):'')
  parent.append(link)
  return link
}

const names={openlibrary:'Open Library',bnf:'BnF',openopus:'Open Opus',musicbrainz:'MusicBrainz'}
export const specialist=id=>Object.hasOwn(names,id)
const verify=x=>{if(!x) throw Error('Notice invalide ou incomplète.')}
const clean=(value,n=240)=>typeof value==='string'?value.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,n):''
const year=value=>String(value??'').match(/^\d{4}\b/)?.[0]||''
export function specialistQuery(provider,input){
  const q=clean(input)
  verify(q && q.length<=120&&q===input.trim()&&/^[\p{L}\p{M}\p{N} .’'&(),!?+-]+$/u.test(q)&&
    !/(?:\w\.\w{2,}|^[a-f0-9-]{24,}$|^(?:download|track|img|video) *\d*$)/i.test(q))
  const isbn=q.replace(/[ -]/g,'')
  const byISBN=/^97[89]\d{10}$/.test(isbn)
  if(byISBN) verify(isbn.split('').reduce((sum,c,i)=>sum+Number(c)*(i%2?3:1),0)%10===0)
  else verify(/\p{L}/u.test(q))
  if(provider==='bnf') return 'https://catalogue.bnf.fr/api/SRU?'+new URLSearchParams({
    version:'1.2',operation:'searchRetrieve',query:byISBN?'bib.isbn all "'+isbn+'"':'bib.title all "'+q+'"',
    maximumRecords:'5',recordSchema:'dublincore'})
  if(provider==='openlibrary') return 'https://openlibrary.org/search.json?'+new URLSearchParams({
    [byISBN?'isbn':'title']:byISBN?isbn:q,fields:'key,title,author_name,first_publish_year',limit:'5'})
  verify(!byISBN)
  if(provider==='openopus') return 'https://api.openopus.org/composer/list/search/'+encodeURIComponent(q)+'.json'
  verify(provider==='musicbrainz')
  return 'https://musicbrainz.org/ws/2/release/?'+new URLSearchParams({query:'release:"'+q+'"',limit:'5',fmt:'json'})
}

export function parseSru(text){
  verify(typeof text==='string'&&text.length<=512000&&!/<!DOCTYPE|<!ENTITY/i.test(text))
  const doc=new DOMParser().parseFromString(text,'application/xml')
  const nodes=(root,key)=>Array.from(root.getElementsByTagNameNS('*',key))
  verify(doc.documentElement.localName==='searchRetrieveResponse'&&!nodes(doc,'parsererror').length&&
    !nodes(doc,'diagnostic').length&&!nodes(doc,'diagnostics').length)
  const total=nodes(doc,'numberOfRecords')[0]?.textContent?.trim()
  const records=nodes(doc,'recordData')
  verify(/^\d+$/.test(total)&&records.length<=5&&(Number(total)===0?records.length===0:records.length>0))
  return {notices:records.map(row=>{
    const values=key=>nodes(row,key).map(n=>n.textContent.trim())
    const link=values('identifier').find(v=>/^https?:\/\/catalogue\.bnf\.fr\/ark:\/12148\/cb\d{8}[a-z0-9]$/.test(v))
    return {id:link?.split('/').pop(),name:values('title')[0],summary:values('creator').slice(0,3).join(', '),
      year:values('date')[0],language:values('language')[0]}
  })}
}

// Store only the bounded projection. Revalidate imported projections too.
export function specialistProjection(provider,data){
  verify(specialist(provider)&&data&&!data.error&&!data.errors)
  let items
  if(Array.isArray(data.notices)) items=data.notices
  else if(provider==='openlibrary'){
    verify(Number.isSafeInteger(data.numFound)&&Array.isArray(data.docs)&&data.docs.length<=5&&
      (data.numFound===0?data.docs.length===0:data.docs.length>0))
    items=data.docs.map(d=>({id:d.key?.match(/^\/works\/(OL\d+W)$/)?.[1],name:d.title,
      summary:d.author_name?.slice(0,4).join(', '),year:d.first_publish_year}))
  }else if(provider==='openopus'){
    verify(String(data.status?.success)==='true'&&Array.isArray(data.composers)&&data.composers.length<=500)
    items=data.composers.slice(0,8).map(d=>({id:String(d.id),name:d.complete_name,
      summary:[year(d.birth),year(d.death),clean(d.epoch)].filter(Boolean).join(' · ')}))
  }else if(provider==='musicbrainz'&&Array.isArray(data.media)){
    verify(mbid.test(data.id)&&data.media.length<=30)
    const tracks=[]
    for(const disc of data.media){
      verify(Array.isArray(disc.tracks)&&disc.tracks.length<=200)
      for(const row of disc.tracks){
        const name=clean(row.title||row.recording?.title)
        if(name&&tracks.length<200) tracks.push([disc.position,row.position].filter(Number.isSafeInteger).join('.')+' · '+name)
      }
    }
    items=[{id:data.id,name:data.title,year:data.date,tracks,coverArt:data['cover-art-archive']}]
  }else if(provider==='musicbrainz'){
    verify(Array.isArray(data.releases)&&data.releases.length<=5)
    items=data.releases.map(d=>({id:d.id,name:d.title,year:d.date,
      summary:[d['artist-credit']?.slice(0,4).map(a=>clean(a.name)).join(', '),clean(d.country),clean(d.barcode)].filter(Boolean).join(' · ')}))
  }
  verify(items&&items.length<=8)
  const notices=[]
  for(const row of items){
    const item={provider:names[provider],id:row?.id,name:clean(row?.name),year:year(row?.year),
      summary:clean(row?.summary,600),language:clean(row?.language,32)}
    if(provider==='musicbrainz'&&Array.isArray(row?.tracks)&&row.tracks.length<=200){
      item.tracks=row.tracks.map(v=>clean(v,260)).filter(Boolean)
      // Release availability only. A flag never grants permission to fetch artwork.
      const {front,back,count}=row.coverArt||{}
      if(typeof front==='boolean'&&typeof back==='boolean'&&Number.isSafeInteger(count)&&
        count>=0&&(count>0||(!front&&!back))) item.coverArt={front,back,count}
    }
    if(item.name&&additionalCreditUrl(item)) notices.push(item)
  }
  verify(!items.length||notices.length)
  return {notices}
}

export function specialistPanel(parent,{kind,title,composer,enabled,request,allowed,signal,accept,acceptComposer}){
  const services=(kind==='audiobook'?['bnf','openlibrary']:kind==='music'?['openopus','musicbrainz']:[])
    .filter(id=>enabled(id)&&(id!=='musicbrainz'||identifiedClient()))
  if(!services.length) return
  const root=document.createElement('section')
  parent.append(root)
  const active=new Set()
  const dispose=()=>{
    for(const ctrl of active) ctrl.abort()
    signal?.removeEventListener('abort',dispose)
    root.remove()
  }
  signal?.addEventListener('abort',dispose,{once:true})
  const add=(parent,tag,text)=>{
    const node=document.createElement(tag)
    node.textContent=text
    parent.append(node)
    return node
  }
  for(const id of services){
    const box=add(root,'details','')
    add(box,'summary',names[id]+' · '+(id==='openopus'?'Compositeur':id==='musicbrainz'?'Édition musicale':'Notice du livre'))
    const label=add(box,'label',id==='openopus'?'Nom du compositeur':id==='musicbrainz'?'Titre de l’album':'Titre ou ISBN-13')
    const input=add(label,'input','')
    input.maxLength=120
    input.value=id==='openopus'?clean(composer):title
    const action=add(box,'button','Autoriser cette recherche sur '+names[id])
    action.type='button'
    add(box,'p','Ce service recevra le terme saisi et votre adresse IP. Envoi ponctuel, sans reprise automatique.'+
      (id==='musicbrainz'?' Usage non commercial uniquement.':''))
    const results=add(box,'div','')
    results.setAttribute('role','status')
    let current
    function cancel(){
      current?.abort()
      active.delete(current)
      results.replaceChildren()
      action.disabled=false
    }
    input.oninput=cancel
    box.ontoggle=()=>{if(!box.open) cancel()}
    action.onclick=async()=>{
      cancel()
      const ctrl=current=new AbortController()
      active.add(ctrl)
      const valid=()=>!ctrl.signal.aborted&&!signal?.aborted&&box.open&&root.isConnected&&allowed()&&enabled(id)
      if(!valid()) return
      let url
      try{url=specialistQuery(id,input.value)}catch{results.textContent='Vérifiez le terme ou le numéro ISBN-13.';return}
      action.disabled=true
      results.textContent='Recherche…'
      try{
        const res=await request({provider:id,url,operation:'search',kind,signal:ctrl.signal,allowed:valid,interactiveOnly:true})
        verify(res.ok)
        const text=await res.text()
        if(!valid()) return
        const data=id==='bnf'&&text.trimStart().startsWith('<')?parseSru(text):JSON.parse(text)
        const {notices}=specialistProjection(id,data)
        const transient=/no-store/i.test(res.headers.get('cache-control')||'')
        results.textContent=!notices.length?'Aucune notice.':transient?'Consultation temporaire uniquement.':'Vérifiez l’identité avant de confirmer.'
        for(const notice of notices){
          const item={...notice,fetchedAt:Date.now()}
          const card=add(results,'article','')
          add(card,'strong',item.name)
          add(card,'p',[item.summary,item.year,item.language].filter(Boolean).join(' · '))
          renderAdditionalCredit(card,item)
          const save=id==='openopus'?acceptComposer:accept
          if(!save||transient) continue
          if(id==='musicbrainz'){
            const load=add(card,'button','Demander les pistes de cette édition à MusicBrainz')
            load.type='button'
            const feedback=add(card,'small','')
            feedback.setAttribute('role','status')
            load.onclick=async()=>{
              if(!valid()) return
              load.disabled=true
              feedback.textContent='Chargement des pistes…'
              try{
                const url='https://musicbrainz.org/ws/2/release/'+item.id+'?inc=recordings&fmt=json'
                const response=await request({provider:id,url,operation:'details',kind,signal:ctrl.signal,allowed:valid,interactiveOnly:true})
                if(response.status===503||response.status===429)
                  throw Object.assign(Error('Limite MusicBrainz'),{code:'limit'})
                verify(response.ok)
                const data=specialistProjection(id,await response.json()).notices[0]
                verify(data?.id===item.id&&data.tracks?.length)
                if(!valid()) return
                add(card,'p',data.tracks.join(' · '))
                feedback.textContent=''
                if(!/no-store/i.test(response.headers.get('cache-control')||'')){
                  item.tracks=data.tracks
                  if(data.coverArt) item.coverArt=data.coverArt
                }
                else add(card,'small','Pistes temporaires, sans enregistrement.')
              }catch(error){
                if(!valid()) return
                feedback.textContent=error.code==='limit'?'MusicBrainz limite les demandes. Réessayez après le délai du service.':
                  error.code==='budget'?'Budget de la sélection atteint.':'Pistes indisponibles pour cette édition.'
                load.disabled=['budget','denied'].includes(error.code)
                if(!load.disabled) load.textContent='Réessayer les pistes de cette édition'
              }
            }
          }
          const choose=add(card,'button',id==='openopus'?'Confirmer le compositeur':'Associer cette notice')
          choose.type='button'
          choose.onclick=async()=>{
            if(!valid()) return
            choose.disabled=true
            try{await save({...item,selectedAt:Date.now()});cancel()}
            catch{if(valid()) add(card,'p','Enregistrement impossible.')}
          }
        }
      }catch{if(valid()) results.textContent='Notice différée ou indisponible. Consultez le suivi.'}
      finally{if(valid()) action.disabled=false}
    }
  }
  return dispose
}
