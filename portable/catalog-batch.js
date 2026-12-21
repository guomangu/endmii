import {projectEditorial} from './catalog-editorial.js'
import {workKey} from './catalog-summary.js'
import {eligibleSource} from './catalog-plan.js'
import {queryTitle,scopedProvider,creditUrl} from './catalog-online.js'
import {automaticEnabled} from './catalog-transport.js'

// An explicit preview is also the immutable scope of the consent. Only the
// current page of groups can be submitted. No background scan on navigation.
export function* plans(groups,config,allowed,goal){
  if(!config.enabled||goal==='image') return
  for(const group of groups){
    yield null // let the caller yield the UI on sparse, very large selections
    const list=group.filter(row=>eligibleSource(row)&&allowed(row))
    if(!list.length) continue
    const row=list[0], saved=list.find(r=>creditUrl(r.editorial))?.editorial
    if(saved && list.some(r=>r.editorial && creditUrl(r.editorial)!==creditUrl(saved))) continue
    if(saved && (goal==='essential'||goal==='summary'&&saved.summary)) continue
    const service=saved?.provider || (row.type==='series'?'TVmaze':['film','music'].includes(row.type)?'Wikidata':null)
    if(!['TVmaze','Wikidata'].includes(service)||!config.providers.includes(service.toLowerCase())) continue
    const term=saved?String(saved.id):queryTitle(row.type==='music'?row.album:row.title)
    if(!term||!saved&&(!row.type||row.type==='unknown')) continue
    yield {list,service,term,saved,kind:row.type,groupId:row.group||row.id}
  }
}

export function batchPanel(container,{session,groups,config,allowed,taskId,signal,accept,goal,enqueue}){
  const node=(parent,tag,text)=>{
    const el=document.createElement(tag)
    el.textContent=text
    parent.append(el)
    return el
  }
  if(goal==='image'){
    node(container,'p','Demandez les images sur chaque fiche pour vérifier leur provenance.')
    return
  }
  const iterator=plans(groups,config,allowed,goal)
  const max=config.profile==='rich'?1:Math.min(20,config.limits.task)
  const alive=()=>!signal.aborted&&container.isConnected
  function page(){
    container.replaceChildren()
    const info=node(container,'p','Préparation des propositions…')
    info.setAttribute('role','status')
    const choices=[]
    function collect(){
      if(!alive()) return
      const start=performance.now()
      while(choices.length<max){
        const {value,done}=iterator.next()
        if(done) break
        if(value){
          const row=node(container,'article','')
          const label=node(row,'label','')
          const input=document.createElement('input')
          input.type='checkbox'
          label.append(input,' '+value.service+' · '+(value.saved?'Identifiant ':'')+value.term+' · '+value.list.length+' fichier(s)')
          choices.push({...value,row,input})
        }
        if(performance.now()-start>6){setTimeout(collect,0);return}
      }
      if(!choices.length){info.textContent='Aucun autre groupe à interroger.';return}
      info.textContent='Cochez les termes à communiquer aux services indiqués. Ils verront aussi votre adresse IP. Un envoi ne peut pas être rappelé. Les réponses restent des propositions.'
      const button=(parent,text,fn)=>{
        const b=node(parent,'button',text)
        b.type='button'
        b.onclick=fn
        return b
      }
      const run=button(container,'Autoriser les demandes cochées',async()=>{
        const selected=choices.filter(c=>c.input.checked)
        if(!selected.length){info.textContent='Sélectionnez au moins une demande.';return}
        run.disabled=true
        later.disabled=true
        next.disabled=true
        for(const c of choices) c.input.disabled=true
        const control=new AbortController()
        const stop=button(container,'Arrêter la collecte',()=>control.abort())
        const combined=AbortSignal.any([control.signal,signal])
        let done=0
        for(const c of selected){
          if(!alive()||combined.aborted) break
          const valid=()=>alive()&&!combined.aborted&&c.list.every(allowed)
          if(!valid()) continue
          info.textContent='Demandes traitées · '+done+' / '+selected.length
          const api=scopedProvider(session,{taskId,groupId:c.groupId,allowed:valid,signal:combined})
          try{
            const results=c.saved?[await api.details(c.saved)]:await api.search(c.term,c.kind)
            if(!valid()) break
            if(!results.length) node(c.row,'p','Aucun candidat compatible.')
            for(const result of results){
              const {poster,...fields}=result
              const item={...c.saved,...Object.fromEntries(Object.entries(fields).filter(([,v])=>
                v!=null&&v!==''&&(!Array.isArray(v)||v.length))),provider:c.service}
              if(!creditUrl(item)) continue
              const link=node(c.row,'a',item.name+' · '+(c.service==='TVmaze'?'TVmaze CC BY-SA':'Wikidata CC0'))
              link.href=creditUrl(item)
              link.rel='noopener noreferrer'
              link.target='_blank'
              node(c.row,'p',item.summary||item.year||'')
              if(!api.canSave()){node(c.row,'small','Consultation temporaire.');continue}
              const save=button(c.row,'Associer à ce groupe',async()=>{
                if(!alive()||!c.list.every(allowed)) return
                save.disabled=true
                try{await accept(c.list,{...item,selectedAt:Date.now(),enriched:!!c.saved||!!item.enriched})}
                catch{if(alive()) node(c.row,'p','Association non enregistrée.')}
              })
            }
          }catch(error){
            if(valid()) node(c.row,'p',error.code==='budget'?'Budget atteint.':'Demande différée ou indisponible.')
            if(['budget','storage','denied'].includes(error.code)) break
          }finally{api.close()}
          done++
        }
        if(alive()){
          stop.remove()
          info.textContent='Demandes traitées · '+done+' / '+selected.length
          next.disabled=false
        }
      })
      const later=button(container,'Autoriser les demandes cochées avec reprise pendant 24 h',async()=>{
        const selected=choices.filter(c=>c.input.checked)
        if(!selected.length){info.textContent='Sélectionnez au moins une demande.';return}
        run.disabled=later.disabled=next.disabled=true
        let sent=0
        try{
          for(const c of selected){
            if(!alive() || !c.list.every(allowed)) break
            await enqueue({id:crypto.randomUUID(),taskId,groupId:c.groupId,provider:c.service.toLowerCase(),
              kind:c.kind,term:c.term,ids:c.list.map(row=>row.id),saved:c.saved})
            c.input.checked=false
            c.input.disabled=true
            sent++
          }
        }catch{
          if(alive()) info.textContent='Enregistrement interrompu après '+sent+' demande(s).'
          return
        }finally{
          run.disabled=later.disabled=next.disabled=false
        }
        if(alive()) info.textContent=sent+' demande(s) enregistrée(s). Consultez Recherches différées pour les arrêter.'
      })
      later.hidden=!enqueue
      if(enqueue) node(container,'small','Avec reprise, les services cochés pourront recevoir ces demandes pendant 24 h après déverrouillage, même après avoir quitté la fiche.')
      const next=button(container,'Examiner les groupes suivants',page)
      next.hidden=choices.length<max
    }
    collect()
  }
  page()
}

// A batch consent covers public work titles only. Neither paths nor second
// guesses (translations, folder aliases, track names) are ever submitted.
const normalized=value=>typeof value==='string'?value.normalize('NFC').trim()
  .toLowerCase().replace(/’/g,"'").replace(/×/g,'x').replace(/\s+/g,' '):''
export function publicIdentity(row){
  return JSON.stringify([row.group,row.seriesRoot,row.type,row.title,row.year])
}
const projectionVersion=7
export function coverageProfile(row){
  const card=row.editorial||{},series=row.type==='series',music=row.type==='music'
  const field=(key,value,applicable=true)=>!applicable?'unavailable':card.fields?.[key]?.locked?'locked':
    value?'present':card.fields?.[key]?.state==='notProvided'?'notProvided':'missing'
  return {
    summary:field('summary',card.summary),
    genres:field('genres',card.genres?.length),
    credits:field('cast',card.cast?.length||card.directors?.length||card.artists?.length),
    illustration:field('poster',card.poster||card.image,series),
    absolute:field('episodes',card.episodes?.some(ep=>ep.id===row.providerPosition?.episodeId&&ep.title),
      series&&row.absolute!=null&&row.providerPosition?.mapping==='verified'),
    track:field('tracks',card.sourceTrack,music&&!!row.track&&!!row.knownTags?.title)
  }
}
// Compare works, not the number of episodes or cast members. Do not penalize
// a locked field or one the provider explicitly cannot supply.
function missingShare(row,plan){
  if(!row.editorial) return 1
  const states=Object.values(plan.profile).filter(s=>s==='present'||s==='missing')
  const card=row.editorial
  for(const key of ['country','language',...(row.type==='film'?['studios','directors']:[])]){
    if(card.fields?.[key]?.locked||card.fields?.[key]?.state==='notProvided') continue
    states.push(card[key]?.length?'present':'missing')
  }
  if(plan.priority===1) states.push('missing')
  return states.length?states.filter(s=>s==='missing').length/states.length:0
}
export function refreshPlan(row,now=Date.now()){
  const saved=row.editorial
  const denied=reason=>({allowed:false,reason,due:false,priority:Infinity})
  if(row.editorial?.positionConflicts?.length) return denied('ambiguous')
  if(row.searchRefused||row.personal||row.excluded) return denied('private')
  if(!eligibleSource(row)||row.workConflict||row.veto||row.separated||row.relations?.length||
    row.partial||row.compilation||row.rejected||!['series','film','music'].includes(row.type)) return denied('protected')
  if(!saved) return row.manual?denied('protected'):{allowed:true,due:true,priority:0,reason:'new'}
  if(saved.automatic!==true||saved.provider!==(row.type==='series'?'TVmaze':'Wikidata')||!creditUrl(saved)) return denied('protected')
  const proof=row.providerPosition
  const positions=row.type==='series'&&!saved.fields?.episodes?.locked&&(row.absolute==null?
    (row.episodes||[]).some(n=>!saved.episodes?.some(ep=>ep.season===row.season&&ep.number===n&&ep.title)):
    proof?.mapping==='verified'&&proof.provider===saved.provider&&proof.showId===saved.id&&proof.absolute===row.absolute&&
      !saved.episodes?.some(ep=>ep.id===proof.episodeId&&ep.title))
  const profile=coverageProfile(row)
  const missing=Object.values(profile).includes('missing')
  const priority=positions?1:missing?2:3
  const expires=Number(saved.checkedAt)+(priority===3?7*86400000:900000)
  const due=saved.projectionVersion!==projectionVersion||!Number.isFinite(expires)||expires<=now||saved.recheckAt<=now
  return {allowed:true,due,priority,profile,reason:due?(positions?'position':missing?'missing':'stale'):'fresh'}
}
export function automaticIdentity(row,localOnly=false){
  const confirmed=row.folderOnly&&row.confirmedTitle===publicIdentity(row)
  if(row.folderOnly&&!confirmed&&!localOnly) return
  const saved=row.editorial
  if(!refreshPlan(row).allowed) return
  const undated=row.type==='series'&&row.year==null
  const albumWithoutYear=row.type==='music'&&row.year==null
  if(albumWithoutYear&&(!row.knownTags?.title||!row.knownTags.albumArtist||
    normalized(row.knownTags.album)!==normalized(row.album)||
    normalized(row.knownTags.albumArtist)!==normalized(row.albumArtist))) return
  if(!undated&&!albumWithoutYear&&!/^(?:18|19|20)\d\d$/.test(String(row.year))) return
  if(undated&&!(Number.isSafeInteger(row.absolute)&&row.absolute>0&&row.absolute<=9999)&&(!Number.isSafeInteger(row.season)||row.season<0||row.season>999||
    !Array.isArray(row.episodes)||!row.episodes.length||row.episodes.length>50||
    row.episodes.some(n=>!Number.isSafeInteger(n)||n<0||n>9999))) return
  const term=queryTitle(row.type==='music'?row.album:row.title)
  if(!term||/^(?:img|vid|dsc|pxl|mov|screenshot|capture|download|track|video|vidéo|film|album|série|unknown|inconnu|untitled|sans titre)(?:[ -]*\d+)*$/i.test(term)||
    /(?:^|[^\p{L}\p{N}])(?:prive[es]*|private|personnel(?:le)?s?|vacances|anniversaire|mariage|famille|confidentiel(?:le)?s?|reunion|enregistrement|capture d['’]ecran|screen[ -]?(?:recording|capture|shot)|(?:zoom|teams)[ -]meeting)(?![\p{L}\p{N}])/iu.test(term.normalize('NFD').replace(/\p{M}/gu,''))) return
  const artist=row.type==='music'?normalized(row.albumArtist):''
  if(row.type==='music'&&!artist) return
  const provider=row.type==='series'?'TVmaze':'Wikidata'
  const year=undated||albumWithoutYear?'':String(row.year), name=normalized(term)
  // Never send a folder inferred from bare episode numbers or personal paths.
  if((undated||row.type==='series'&&row.seriesRoot)&&!confirmed&&!localOnly){
    // Strip only a bounded release tag. The actual title must follow it
    // and be delimited from both longer names and unrelated folder aliases.
    const stem=normalized((row.name||'').replace(/^\s*\[[^\]\r\n]{1,64}\]\s*/u,'').replace(/[._]+/g,' '))
    const explicit=normalized(term.replace(/[._]+/g,' '))
    if(!stem.startsWith(explicit+' ')&&
      !(stem.startsWith(explicit)&&/^[-–—]\d{1,4}(?:v\d+)?(?:[-–— ]|$)/i.test(stem.slice(explicit.length)))) return
  }
  return {provider,term,year,name,artist,saved,key:JSON.stringify([row.type,name,year,artist,row.workIdentity||row.group])}
}

function positions(list){
  const keys=new Set()
  for(const row of list) for(const n of row.episodes||[]) keys.add(row.season+':'+n)
  return keys
}

async function verifiedDetails(api,id,kind,valid,required,choose,list,report){
  // Inspect the entire bounded response, including names outside the
  // five suggestions displayed in the manual picker.
  const found=id.saved?[id.saved]:await api.search(id.term,kind,{all:true})
  if(!valid()||!api.canSave()) return
  // Accent tolerance is confined to dated films. Keep all homonyms in
  // contention and require explicit film type and year on a relaxed match.
  const fold=value=>value.normalize('NFD').replace(/([a-z])\p{M}+/gu,'$1')
  const sameTitle=name=>name===id.name||kind==='film'&&id.year&&fold(name)===fold(id.name)
  const compatible=id.saved?found:found.filter(item=>(sameTitle(normalized(item.name))||
    kind==='film'&&id.year&&item.matchedTitle&&normalized(item.matchedTitle)===id.name)&&(!id.year||!item.year||String(item.year)===id.year))
  const dated=compatible.filter(item=>item.year && String(item.year)===id.year)
  const corroborate=id.provider==='Wikidata'&&dated.length>0&&dated.length<compatible.length
  const matches=corroborate?dated:compatible
  if(!matches.length){ report('missing'); return }
  let selected=matches.length===1?matches[0]:null
  if(!selected&&id.provider==='TVmaze'&&choose){
    const options=matches.slice(0,3).map(({id,name,year,poster})=>({id,name,year,poster,provider:'TVmaze'}))
    const choice=await choose(list.slice(),options)
    if(!valid()) return
    selected=matches.slice(0,3).find(entry=>entry.id===choice)
  }
  if(!selected){report('ambiguous');return}
  const candidate={...selected,provider:id.provider}
  if(!creditUrl(candidate)) return
  const details=await api.details(candidate,{allowPartialFilm:kind==='film'})
  if(!valid()||!api.canSave()||details.id!==candidate.id) return
  const name=normalized(details.name)
  if(id.saved?name!==normalized(id.saved.name||id.term):!sameTitle(name)&&
    !(kind==='film'&&id.year&&details.englishTitle&&normalized(details.englishTitle)===id.name)) return
  if(!id.saved&&(name!==id.name||normalized(candidate.name)!==id.name)&&
     (details.verifiedType!=='film'||String(details.year)!==id.year)) return
  if(required){
    if(!details.year&&!id.saved?.year){report('missing');return}
    if(details.year&&(!/^(?:19|20)\d\d$/.test(details.year)||candidate.year&&candidate.year!==details.year)) return
    const actual=new Set((details.episodes||[]).map(ep=>ep.season+':'+ep.number))
    if(!id.saved&&required.size&&![...required].some(key=>actual.has(key))){report('missing');return}
    if([...required].some(key=>!actual.has(key))) details.coverage='partial'
  }else if(kind==='music'&&!id.year){
    if(details.year&&id.saved?.year&&String(details.year)!==String(id.saved.year)) return
    if(!id.saved){
      if(!details.verifiedType||!details.year){report('missing');return}
      if(details.verifiedType!=='music'||!/^([12]\d{3})$/.test(details.year)) return
      const tracks=new Set((details.tracks||[]).map(name=>normalized(name)))
      const concordant=new Set(list.map(row=>normalized(row.knownTags.title)).filter(name=>name&&tracks.has(name)))
      if(concordant.size<2){report('missing');return}
    }
  }else if(details.year){
    if(String(details.year)!==id.year) return
  }else if(!id.saved||String(id.saved.year)!==id.year){report('missing');return}
  if(id.provider==='Wikidata'&&(corroborate||details.verifiedType)&&details.verifiedType!==kind) return
  if(id.artist){
    const artists=record=>[...(record?.artists||[]),record?.artist].map(normalized).filter(Boolean)
    const evidence=artists(details)
    if(evidence.length&&!evidence.includes(id.artist)) return
    if(!evidence.length&&!artists(id.saved).includes(id.artist)){report('missing');return}
  }
  const item={...details,provider:id.provider,automatic:true,enriched:true,schema:3,projectionVersion,checkedAt:Date.now()}
  if(!item.year&&id.saved?.year) item.year=id.saved.year
  if(Number.isFinite(api.validUntil())) item.recheckAt=api.validUntil()
  if(kind==='series'&&[...positions(list)].some(key=>!details.episodes?.some(ep=>ep.season+':'+ep.number===key))) item.coverage='partial'
  // Only share uncontested work-level values among authorized members.
  // Never borrow positions, individual titles, images or manual overrides.
  for(const field of ['summary','language','country','genres','cast','directors','artists','sagas','studios','poster']){
    if(item[field]?.length) continue
    const values=new Map()
    for(const row of list){
      const saved=row.editorial
      if(row.manual||saved?.fields?.[field]?.locked||saved?.id!==item.id||saved.provider!==item.provider||!saved[field]?.length) continue
      values.set(JSON.stringify(saved[field]),saved[field])
      if(values.size>1) break
    }
    if(values.size===1) item[field]=values.values().next().value
  }
  if(matches.length>1) item.selectedAt=Date.now()
  item.fieldCoverage={
    identity:true,summary:!!item.summary,genres:!!item.genres?.length,
    credits:!!(item.cast?.length||item.directors?.length||item.artists?.length),
    illustration:!!(item.poster||item.image),episodes:!!item.episodes?.length&&item.coverage!=='partial'
  }
  return item
}

export async function autoEnrich({session,groups,config,allowed,taskId,signal,accept,choose,reason,
  evaluations,confirming=false,probe=false,progress=()=>{}}){
  // Inspect the same queue on unlock without submitting or reporting a search.
  if(probe){progress=()=>{};choose=undefined}
  const stats={reasons:{},examined:0,requested:0,matched:0,files:0,ambiguous:0,errors:0,deferred:0,failures:{},stopped:false,
    works:0,total:0,processed:0,sent:0,hits:0,merged:0,active:0,queued:0}
  const codes=new Set(['private','protected','unsupported','incomplete','denied','ambiguous','missing','partial','error'])
  function report(code){
    if(!codes.has(code)) code='incomplete'
    stats.reasons={...stats.reasons,[code]:(stats.reasons[code]||0)+1}
  }
  const active=()=>config?.enabled&&config.automatic===true&&session.access==='owner'&&
    !session.locked&&!session.signal.aborted&&!signal?.aborted
  if(!active()||!taskId) return stats
  const seen=new Set(), localWorks=new Set(), actions=new Map(), siblings=new Map(), dated=new Set()
  let start=performance.now()
  for(const group of groups){
    if(!active()) break
    for(const row of group){
      if(seen.has(row.id)) continue
      seen.add(row.id)
      stats.examined++
      const work=workKey(row)
      if(work) localWorks.add(work)
      stats.works=localWorks.size
      if(row.type==='series'&&row.year!=null) dated.add(normalized(row.title))
      const id=automaticIdentity(row)
      if(!id){
        const fallback=row.personal||row.excluded?'private':
          row.manual||row.pinned||row.editorial||row.rejectedGroups?.length?'protected':
          !['film','music','series','unknown'].includes(row.type)?'unsupported':'incomplete'
        report(reason?.(row)||fallback)
        // Never start a lookup from a folder. A bare episode may inherit a
        // verified identity locally after two named positions corroborate it.
        if(row.type==='series'&&row.year==null&&row.group&&allowed(row)&&
          /^(?:s\d{1,3}e|e(?:p(?:isode)?)? ?)?\d{1,3}(?:[ ._-]|$)/i.test(row.name||'')){
          const local=automaticIdentity(row,true)
          if(local){
            if(!siblings.has(local.key)) siblings.set(local.key,[])
            siblings.get(local.key).push(row)
          }
        }
        continue
      }
      if(!allowed(row)){report(reason?.(row)||'denied');continue}
      const provider=id.provider.toLowerCase()
      if(!config.providers.includes(provider)||!automaticEnabled(session,provider)){report('denied');continue}
      if(!actions.has(id.key)) actions.set(id.key,{id,provider,list:[],priority:Infinity,missing:0,checked:Infinity})
      const action=actions.get(id.key)
      const plan=refreshPlan(row)
      if(plan.due){
        action.priority=Math.min(action.priority,plan.priority)
        action.missing=Math.max(action.missing,missingShare(row,plan))
        action.checked=Math.min(action.checked,Number(row.editorial?.checkedAt)||0)
      }
      if(id.saved&&action.id.saved&&id.saved.id!==action.id.saved.id) action.conflict=true
      if(id.saved) action.id=id
      action.list.push(row)
    }
    if(performance.now()-start>10){
      progress({...stats})
      await new Promise(resolve=>setTimeout(resolve,0))
      start=performance.now()
    }
  }
  const queue=[...actions.values()].filter(action=>Number.isFinite(action.priority)).sort((a,b)=>
    Number(a.priority!==0)-Number(b.priority!==0)||b.missing-a.missing||a.checked-b.checked||a.priority-b.priority)
  stats.total=queue.length
  progress({...stats})
  // Automatic requests run serially. Track each departure (including
  // retries) here, never by subtracting concurrent session-wide counters.
  function onTransfer(event){
    if(!active()) return
    stats.active=Number(event==='sent')
    stats.queued=Number(event==='queued')
    if(event!=='queued') stats[event]++
    progress({...stats})
  }
  function recordFailure(provider,cause){
    const failures=stats.failures[provider]||{}
    stats.failures={...stats.failures,[provider]:{...failures,[cause]:(failures[cause]||0)+1}}
  }
  const paused=new Map()
  for(const {id,provider,list,conflict} of queue){
    if(conflict){report('ambiguous');stats.ambiguous++;stats.processed++;continue}
    if(!active()){stats.stopped=true;break}
    if(!id.saved&&!id.year&&provider==='wikidata'&&new Set(list.map(row=>normalized(row.knownTags.title))).size<2){
      report('incomplete')
      stats.processed++
      continue
    }
    const required=id.year||provider!=='tvmaze'?null:positions(list)
    if(required&&dated.has(id.name)){report('ambiguous');stats.ambiguous++;stats.processed++;continue}
    const valid=()=>active()&&automaticEnabled(session,provider)&&
      list.every(row=>allowed(row)&&automaticIdentity(row)?.key===id.key)
    if(!valid()){report('denied');stats.processed++;continue}
    const row=list[0]
    // Scope all negative decisions to exactly the authorized membership and
    // projection. A new member or changed position must be examined again.
    let digest
    if(evaluations){
      const {sha256}=await import('./crypto.js')
      digest=await sha256(JSON.stringify([projectionVersion,id.key,id.saved?.id,
        list.map(r=>[r.id,r.signature,r.providerPosition,r.editorial?.checkedAt]).sort((a,b)=>a[0].localeCompare(b[0]))]))
      if(!valid()){stats.processed++;continue}
      const prior=evaluations.get(digest)
      if(prior?.taskId===taskId&&['groupBudget','taskBudget'].includes(prior.reason)){
        recordFailure(provider,prior.reason)
        stats.cachedBlocks=(stats.cachedBlocks||0)+1
        stats.blocked=(stats.blocked||0)+1
        stats.processed++
        if(prior.reason==='taskBudget'){stats.stopped=true;break}
        continue
      }
      if(!confirming&&prior&&(prior.reason==='ambiguous'||prior.until>Date.now())){
        if(prior.options?.length) await choose?.(list.slice(),prior.options)
        if(prior.reason==='ambiguous'){stats.ambiguous++;report('ambiguous')}
        else if(['missing','incomplete'].includes(prior.reason)) report(prior.reason)
        stats.processed++
        continue
      }
    }
    const remember=(reason,until,options,taskId)=>{
      if(!digest||!valid()) return
      evaluations.delete(digest)
      if(evaluations.size>=512) evaluations.delete(evaluations.keys().next().value)
      evaluations.set(digest,{reason,until,options,...(taskId?{taskId}:{})})
    }
    // A cached decision or a conflict never needs the suspended provider.
    if(paused.has(provider)){
      if(paused.get(provider)) stats.deferred++
      else report('denied')
      stats.processed++
      continue
    }
    if(probe) return {pending:true}
    const api=scopedProvider(session,{taskId,groupId:row.group||row.id,allowed:valid,signal,deferred:true,onTransfer})
    try{
      stats.requested++
      let failure='incomplete'
      let options
      const select=choose&&((rows,choices)=>{options=choices;return choose(rows,choices)})
      const item=await verifiedDetails(api,id,row.type,valid,required,select,list,code=>{failure=code})
      if(!valid()) continue
      if(!item){
        if(api.canSave()) remember(failure,Math.min(Date.now()+900000,api.validUntil()),options)
        report(failure); stats.ambiguous++; continue
      }

      if(required&&siblings.has(id.key)){
        const verified=new Set((item.episodes||[]).map(ep=>ep.season+':'+ep.number))
        for(const row of siblings.get(id.key)){
          if(allowed(row)&&automaticIdentity(row,true)?.key===id.key&&
             row.episodes?.every(n=>verified.has(row.season+':'+n))) list.push(row)
        }
      }
      const projected=projectEditorial(list,item)
      if(projected.some(r=>r.editorial?.coverage==='partial')) report('partial')
      const changed=list.filter((row,index)=>row!==projected[index])
      if(!changed.length){
        const ttl=list.some(r=>refreshPlan(r).priority<3)?900000:7*86400000
        remember('unchanged',Math.min(Date.now()+ttl,item.recheckAt??Infinity))
      }else if(await accept(changed,item)!==false){
        stats.matched++
        stats.files+=changed.length
      }
    }catch(error){
      if(!active()){stats.stopped=true;break}
      const code=error?.code
      const cause=code==='budget'?
        (error.groupOnly||error.scope==='group'?'groupBudget':error.scope==='task'?'taskBudget':
          error.scope==='daily'?'dailyBudget':'budget'):
        ['network','limit','storage','invalid','denied','cancelled'].includes(code)?code:'unknown'
      const diagnosis=provider==='wikidata'&&cause==='invalid'?
        (['invalidSearch','invalidLabels'].includes(error.stage)?error.stage:'invalidEntity'):cause
      if(cause==='dailyBudget'){
        // This reservation never left the device. The same rolling budget
        // covers every provider, including the unexamined tail of the queue.
        const remaining=stats.total-stats.processed
        stats.dailyBudget=true
        stats.failures={...stats.failures,local:{dailyBudget:remaining}}
        if(Number.isSafeInteger(error.retryAt)&&error.retryAt>0){
          stats.dailyDeferred=remaining
          stats.deferred+=remaining
          stats.retryAt=Math.max(stats.retryAt||0,error.retryAt)
        }else stats.blocked=(stats.blocked||0)+remaining
        break
      }
      recordFailure(provider,diagnosis)
      if(cause==='groupBudget'||cause==='taskBudget') remember(cause,0,undefined,taskId)
      report(cause==='denied'?'denied':'error')
      stats.errors++
      // Group and task quotas do not refill on a one-minute timer.
      const deadline=Number.isSafeInteger(error?.retryAt)&&error.retryAt>Date.now()?error.retryAt:0
      const retry=cause==='network'||cause==='limit'
      if(retry){
        stats.retryAt=Math.max(stats.retryAt||0,deadline||Date.now()+60000)
        stats.deferred++
      }else stats.blocked=(stats.blocked||0)+1
      if(cause==='groupBudget') continue
      if(['limit','denied','network'].includes(cause)){
        paused.set(provider,retry)
        stats.stopped=true
        continue
      }
      if(['budget','storage','cancelled'].includes(code)){
        stats.stopped=true
        break
      }
    }finally{
      api.close()
      stats.active=stats.queued=0
      stats.processed++
      progress({...stats})
    }
  }
  return stats
}
