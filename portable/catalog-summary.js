// Count the same local identities as the library, independently of provider eligibility.
import {displayKey} from './catalog-relations.js'

export function workKey(row){
  if(row.removed||row.excluded||row.type==='unknown'||row.type==='bonus') return
  const isolated=row.separated||row.veto||row.rejectedGroups?.includes(row.group)
  return JSON.stringify([row.type,isolated?row.id:displayKey(row)])
}

export function scanSummary(rows,index,roots,allowed,breakdown=false,identities){
  const selected=new Set(roots||[])
  const all=!roots||selected.has('')
  // Keep the optional identity sets in memory only for the duration of a scan.
  const {episodes=new Set(),series=new Set()}=identities||{}
  episodes.clear()
  series.clear()
  const works=new Set(), folders=new Map(), branches=new Map()
  const valid=file=>file&&allowed(file)&&!file.trashed&&!file.trash&&!file.pending&&!file.excluded&&!file.temporary
  const root=selected.size===1?[...selected][0]:null
  if(breakdown&&root&&valid(index.get(root))){
    for(const file of index.values()) if(file.folder&&file.parent===root&&valid(file))
      folders.set(file.id,{name:file.name,works:new Map(),files:0,unknown:0,bonus:0})
  }
  function branch(file){
    if(all||selected.has(file.id)) return true
    let id=file.parent
    const path=[]
    let result=false
    while(id&&path.length<256){
      if(branches.has(id)){result=branches.get(id);break}
      const parent=index.get(id)
      if(!valid(parent)||!parent.folder) break
      if(selected.has(id)){result=path.at(-1)||true;break}
      path.push(id)
      id=parent.parent
    }
    for(const node of path) branches.set(node,result)
    return result
  }
  let unknown=0,bonus=0,files=0
  for(const row of rows){
    if(row.removed||row.excluded) continue
    const file=index.get(row.id)
    if(!valid(file)) continue
    const dir=branch(file)
    if(!dir) continue
    const part=folders.get(dir)
    files++
    if(part) part.files++
    const key=workKey(row)
    if(key){
      works.add(key)
      if(row.type==='series'){
        series.add(key)
        for(const n of row.episodes||[]) episodes.add(JSON.stringify([key,'season',row.season,n]))
        if(!row.episodes?.length&&row.absolute!=null) episodes.add(JSON.stringify([key,'absolute',row.arc,row.absolute]))
      }
      if(part) part.works.set(key,row.album||row.title||file.name)
    }else if(row.type==='bonus'){
      bonus++
      if(part) part.bonus++
    }else{
      unknown++
      if(part) part.unknown++
    }
  }
  return {episodes:episodes.size,works:works.size,series:series.size,files,unknown,bonus,folders}
}

// Only render known aggregate counters. Provider responses may contain user data.
const providers={tvmaze:'TVmaze',wikidata:'Wikidata'}
const causes={
  network:'réseau indisponible',limit:'limite du fournisseur',budget:'quota local atteint',
  groupBudget:'quota par œuvre atteint',taskBudget:'quota de l’analyse atteint',
  denied:'accès refusé',storage:'stockage local indisponible',invalid:'réponse invalide',
  invalidSearch:'résultats de recherche invalides',invalidEntity:'fiche invalide',invalidLabels:'libellés associés invalides',
  cancelled:'annulation',unknown:'cause indéterminée'
}
export function failureSummary(stats){
  const parts=[]
  // Previous summaries attached this local cap to the first provider tried.
  if(['local',...Object.keys(providers)].some(id=>{
    const n=stats?.failures?.[id]?.dailyBudget
    return Number.isSafeInteger(n)&&n>0
  })) parts.push('Budget local sur 24 h atteint')
  for(const [id,name] of Object.entries(providers)){
    const failures=stats?.failures?.[id]
    if(!failures) continue
    const details=[]
    for(const [code,label] of Object.entries(causes)){
      const n=failures[code]
      if(Number.isSafeInteger(n)&&n>0) details.push(label+' ('+n+')')
    }
    if(details.length) parts.push(name+' — '+details.join(', '))
  }
  return parts.join(' · ')
}

// The denominator is a queue of provider lookups, never the number of local works.
export function transferSummary(stats,works=stats.works){
  const count=n=>Number.isSafeInteger(n)&&n>=0?n:0
  const amount=(n,word)=>count(n)+' '+word+(count(n)>1?'s':'')
  const parts=[]
  if(works!=null) parts.push(amount(works,'œuvre')+' en local')
  if(stats.stopped) parts.push('Recherche interrompue')
  if(stats.dailyBudget) parts.push(amount(stats.sent,'requête')+' API')
  else if(stats.total) parts.push((stats.total===1?'Recherche en ligne':'Recherches en ligne')+' '+count(stats.processed)+' / '+count(stats.total))
  else parts.push(stats.phase==='done'?'Aucune recherche en ligne':'Préparation des recherches')
  if(stats.sent&&!stats.dailyBudget) parts.push(amount(stats.sent,'requête')+' API')
  if(stats.hits) parts.push(amount(stats.hits,'réponse')+' en cache')
  if(stats.matched||stats.phase==='done') parts.push(amount(stats.matched,'association'))
  if(stats.queued) parts.push(count(stats.queued)+' en attente')
  // A local spending cap prevented a request from leaving this device.
  // Show its own diagnosis, without counting it again as an API failure.
  // Memoized caps appear in failures without throwing a new exception.
  let errors=count(stats.errors)+count(stats.cachedBlocks)
  for(const provider of Object.keys(providers)){
    const failures=stats.failures?.[provider]
    for(const key of ['budget','taskBudget','groupBudget','dailyBudget']) errors-=count(failures?.[key])
  }
  if(errors>0) parts.push(amount(errors,'erreur'))
  const details=failureSummary(stats)
  if(details) parts.push(details)
  return parts.join(' · ')
}

// An operation count measures its phase only. The global meter remains
// indeterminate until the coordinator acknowledges publication and rendering.
export function progressState(event,previous){
  if(!event) return null
  const {runId,attempt=0,sequence=0,phase}=event
  if(previous?.runId && previous.runId===runId){
    const last=previous.attempt??0
    if(attempt<last||attempt===last&&(sequence<=(previous.sequence??-1)||
      ['cancelled','failed','paused','partial','received','done'].includes(previous.phase))) return null
  }
  const complete=phase==='done'&&!event.stopped&&!event.errors&&!event.partial&&!event.pending&&!event.blocked&&!event.remaining&&!event.deferred
  const active=['sync','pull','analysis','inventory','online','enrich','technical','publish','project','present'].includes(phase)
  const label={
    sync:'Synchronisation du coffre',pull:'Synchronisation du coffre',
    technical:'Pistes vidéo',inventory:'Analyse des fichiers',analysis:'Classement',online:'Métadonnées',enrich:'Métadonnées',
    publish:'Enregistrement et publication',project:'Mise à jour de la médiathèque',
    present:'Affichage des résultats',received:'Catalogue reçu du coffre',
    waiting:'Analyse en attente',paused:'Analyse suspendue',cancelled:'Analyse arrêtée · fiches enregistrées conservées',
    failed:'Analyse interrompue',error:'Analyse interrompue',partial:'Analyse partielle',
    done:complete?'Analyse terminée':'Analyse partielle'
  }[phase]||'Médiathèque'
  const count=n=>Number.isSafeInteger(n)&&n>=0?n:0
  const total=count(event.total),done=count(event.processed??event.examined)
  const research=['online','enrich'].includes(phase)
  const files=['analysis','inventory'].includes(phase)
  const counter=(research||files)&&total?done+' / '+total+(research?' recherches traitées':' fichiers'):''
  const provided=phase==='done'&&!complete?'':event.summary
  const summary=provided?.includes(label)?provided:[label,provided||counter].filter(Boolean).join(' · ')
  return {label,summary,active,complete}
}
