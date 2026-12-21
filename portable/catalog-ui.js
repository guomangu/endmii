import {technicalLabels,inspectVideo} from './catalog-technical.js'
import {failureSummary,progressState,scanSummary,transferSummary} from './catalog-summary.js'
import {describeFormat} from './catalog-format.js'
import {centerGroups} from './catalog-centers.js'
import {createBrowser} from './catalog-browser.js'
import {planPage} from './catalog-views.js'
import {organizer} from './catalog-organize.js'
import {parentMedia,seriesComponent,resolveWorks,isVerified,displayKey,groupStats,relatedSources,memberships} from './catalog-relations.js'
import {coverHue,artworkView,workAsset,videoPosters} from './catalog-art.js'
import {compareRows} from './catalog-engine.js'
import {createJob,legacySource,parserStamp} from './catalog-job.js'
import {refreshPlan,autoEnrich,automaticIdentity,publicIdentity} from './catalog-batch.js'
import {dailyUsage} from './catalog-scheduler.js'
import {dailyMax,diagnosis,settings,matchesFacets} from './catalog-plan.js'
import {sagaGroups,sagaNames} from './catalog-page.js'
import {resumeSearches,syncKnowledge} from './catalog-transport.js'
import {providerMatrix,wikipediaCredit,renderAdditionalCredit} from './catalog-additional.js'
import {scopedProvider,queryTitle,clearOnline,creditUrl,configureOnline,readKnownEpisodes} from './catalog-online.js'

function el(tag,label='',cls=''){
  const node=document.createElement(tag)
  node.className=cls
  node.textContent=label
  return node
}
const strip=value=>String(value??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
// One substitution, omission or insertion for a single word of at least five letters.
function matchesText(text,term){
  if(text.includes(term)) return true
  if(term.length<5 || term.length>64 || term.includes(' ')) return false
  for(const word of text.split(/[^\p{L}\p{N}]+/u)){
    if(Math.abs(word.length-term.length)>1) continue
    let i=0
    while(i<term.length && word[i]===term[i]) i++
    if(word.slice(i+Number(word.length>=term.length))===term.slice(i+Number(term.length>=word.length))) return true
  }
  return false
}
const types={image:'Images',book:'Livres',manga:'Mangas',film:'Films',series:'Séries',music:'Musique',podcast:'Podcasts',audiobook:'Livres audio',unknown:'Non identifiés',bonus:'Bonus'}
const audio=type=>['music','podcast','audiobook'].includes(type)
const title=r=>audio(r.type) && r.album || r.title || r.name
const review=r=>r.workConflict || r.review || r.conflicts?.length || r.type==='unknown'
const key=r=>r.group || r.id
export function mount(session,actions){
  const home=document.getElementById('catalog-home'), bar=document.getElementById('catalog-progress')
  let center=actions.center?.()||'', selection
  let rows=[], progress={}, closed=false, reduced=false, page=0, tab='Accueil', detail, timer, lastCard
  // The refusal belongs to a local work, including future files. Keep isolated
  // editions separate even when they point to the same provider identifier.
  const refusedSources=new Map(),refusedGroups=new Set()
  const policyKey=row=>JSON.stringify([row.type,row.separated||row.veto?row.id:key(row),row.edition||''])
  const refusedWork=row=>row.searchRefused||refusedGroups.has(policyKey(row))
  function updateRefusals(delta){
    if(!delta){refusedSources.clear();refusedGroups.clear()}
    let changed=false
    for(const row of delta||[...rows,...removed]){
      if(row.searchRefused){refusedSources.set(row.id,policyKey(row));changed=true}
      else if(refusedSources.delete(row.id)) changed=true
    }
    if(changed){
      refusedGroups.clear()
      for(const identity of refusedSources.values()) refusedGroups.add(identity)
    }
  }
  const posterAttempts=new Set(), retryPoster=new Map()
  let decoded=0
  const art=artworkView(session,async(row,valid,item)=>{
    const {poster,provider}=item
    const commons=provider==='Wikidata'&&config.providers.includes('commons')&&config.providers.includes('wikidata')
    const ref=workAsset(item)
    const active=()=>!refusedWork(row) && valid() && session.access==='owner' && !session.locked && !closed && online && config.automatic &&
      (commons||config.providers.includes('tvmaze')) && byId.has(row.id) && byId.get(row.id).editorial===row.editorial && revision===session.revision &&
      scanRoots!==undefined && included(row,scanRoots===null?null:new Set(scanRoots)) && !privateFolder(row)
    if(!commons&&(!poster || provider!=='TVmaze') || !active() || posterAttempts.has(ref) || retryPoster.get(ref)>Date.now()) return
    posterAttempts.add(ref)
    const api=scopedProvider(session,{taskId,groupId:commons?'commons:'+item.id:row.group||row.id,allowed:active,signal:session.signal})
    try{
      const blob=await (commons?api.illustration(item.id):item.episodeId?api.episodeImage(poster):api.poster(poster))
      retryPoster.delete(ref)
      if(active()) return {blob,save:api.canSave(),active}
    }catch(error){
      if(active()) autoStatus.append(' · Affiche indisponible ('+({budget:'quota',network:'réseau',limit:'limite du fournisseur'}[error.code]||'image refusée')+')')
      if(active()) retryPoster.set(ref,Math.max(Date.now()+30000,Number(error.retryAt)||0))
    }finally{posterAttempts.delete(ref);api.close()}
  },actions.localArt && ((row,valid)=>{
    const file=source(row)
    if(file && (file.thumbnail||audio(row.type))) return ()=>actions.localArt(file,valid)
  }),()=>{decoded++},videoPosters(session,()=>actions.index(),privateFolder))
  let removed=[], rules=[]
  const services=[...providerMatrix,{id:'commons',label:'Wikimedia Commons',enabled:true}]
  const availableServices=services.filter(item=>item.enabled).map(item=>item.id)
  let evaluations=new Map()
  let automaticController, automaticTimer, writingAutomatic=false, runSignature
  const autoStatus=el('div','','mc-auto')
  const results=el('small','','mc-results')
  const suggestions=new Map()
  const reasonLabels={
    private:'dossier privé ou hors sélection',protected:'décision ou fiche conservée',incomplete:'indices insuffisants pour la recherche en ligne',
    unsupported:'format sans recherche automatique',denied:'service non autorisé',ambiguous:'plusieurs correspondances',
    missing:'aucun résultat confirmé',error:'service indisponible',partial:'couverture partielle',
    limit:'limite du fournisseur',budget:'quota atteint',network:'réseau indisponible',storage:'stockage indisponible',
    cached:'réponse en cache',unmapped:'sans numéro fournisseur vérifié'
  }
  const unidentified=n=>n+(n===1?' fichier à identifier':' fichiers à identifier')+' dans le catalogue'
  function reportText(stats,linked,localTitles){
    const amount=(n,unit)=>n+' '+unit+(n>1?'s':'')
    const summary=[amount(stats.examined,'fichier'),amount(stats.works,'œuvre')+' en local',amount(stats.sent,'requête')+' API',amount(stats.matched,'fiche')+(stats.matched>1?' enrichies':' enrichie')]
    summary.push(amount(stats.total,'recherche')+' en ligne prévue'+(stats.total>1?'s':''))
    if(linked) summary.push(linked+(linked===1?' épisode lié':' épisodes liés'))
    if(localTitles) summary.push(localTitles+(localTitles===1?' titre local conservé':' titres locaux conservés'))
    if(stats.hits) summary.push(amount(stats.hits,'réponse')+' en cache')
    const failures=failureSummary(stats)
    for(const [code,n] of Object.entries(stats.reasons||{})){
      if(n>0 && !(code==='error'&&failures) && Object.hasOwn(reasonLabels,code)) summary.push(reasonLabels[code]+' ('+n+')')
    }
    if(failures) summary.push(stats.dailyBudget?failures:'Services en ligne · '+failures)
    if(stats.stopped) summary.push('Recherche interrompue')
    if(!stats.requested) summary.push('Aucune nouvelle requête nécessaire ou autorisée.')
    return summary.join(' · ')
  }
  autoStatus.setAttribute('role','status')
  const emptyAxes=Object.freeze({})
  let personalAxes=emptyAxes
  let commonsChoice, config=settings(), applied, taskId, savedViews=[], knownEpisodes=new Map()
  let excluded=new Set(), undo=[], queue=[], online=false, pendingSave=false
  const queueSet=new Set()
  function enqueuePlayback(list){
    for(const row of list) if(source(row) && !queueSet.has(row.id)) queueSet.add(row.id)
    queue=[...queueSet]
    render()
  }
  function queuePanel(){
    const items=queue.map(id=>byId.get(id)).filter(row=>row && source(row))
    if(!items.length) return
    const panel=el('details'), controls=el('div','','actions')
    panel.append(el('summary','File de lecture · '+items.length))
    controls.append(button('Lire la file',()=>play(items),'primary'),button('Vider la file',()=>{
      queueSet.clear()
      queue=[]
      render()
    }))
    if(session.access==='owner') controls.append(button('Enregistrer comme liste',()=>playlist(items)))
    panel.append(controls)
    let offset=0
    const more=button('Voir plus',append)
    function append(){
      more.remove()
      for(const row of items.slice(offset,offset+30)) panel.append(button('Retirer · '+row.name,()=>{
        queueSet.delete(row.id)
        queue=[...queueSet]
        render()
      }))
      offset+=30
      if(offset<items.length) panel.append(more)
    }
    panel.ontoggle=()=>{if(panel.open && !offset) append()}
    nav.append(panel)
  }
  function playlist(list){
    const files=list.map(source)
    if(files.length && files.every(Boolean) && session.access==='owner') actions.playlist(files)
  }
  function privateFolder(row){
    let file=source(row)
    for(let depth=0;file && depth<256;depth++){
      if(excluded.has(file.parent||'')) return true
      if(!file.parent) return false
      file=actions.index()?.get(file.parent)
      if(!file || !allowed(file)) return true
    }
    return true
  }
  const allowed=r=>!closed && !session.locked && session.hasEntry(r.id)
  const source=r=>allowed(r) && actions.index()?.get(r.id)
  // The landing page reads bounded windows of these maps. Appending a batch
  // touches only its groups, even when the visible index already has 500k rows.
  let extras=0, ambiguous=new Set(), sidecars=new Map()
  let byId=new Map(), groups=new Map(), shelves=new Map(), secondary=new Map()
  let revision, build=0, loading=false, available=false, recentDirty=false, recentTop=[]
  let catalogVersion=0, queryToken=0, queryCache, pendingRender=false
  const cardIdentity=new WeakMap(), opaqueIds=new Map()
  function opaque(id){
    if(!opaqueIds.has(id)) opaqueIds.set(id,String(opaqueIds.size+1))
    return opaqueIds.get(id)
  }
  function shelf(name){
    if(!shelves.has(name)) shelves.set(name,new Map())
    return shelves.get(name)
  }
  let projectionVersion=0
  function updateRow(row){
    projectionVersion++
    const previous=byId.get(row.id)
    if(previous===row && !row.removed) return
    if(previous){
      const id=displayKey(previous), list=groups.get(id)
      const position=list.indexOf(previous)
      if(position>=0) list.splice(position,1)
      if(!list.length) groups.delete(id)
      byId.delete(row.id)
      organize.remove(row.id)
      if(previous.type==='bonus') extras--
      if(previous.sidecarCandidates) sidecars.delete(row.id)
      shelf('Reprendre').delete(row.id)
      for(const relation of previous.relations||[]) secondary.get(relation.group)?.delete(row.id)
      for(const name of [types[previous.type],'Vérifiés','À identifier','Favoris','À suivre','Ajouts récents']) shelf(name).delete(id)
      if(recentTop.some(item=>item.id===id)) recentDirty=true
      if(list.length) for(const item of list) classify(item,id,list)
    }
    if(row.removed || !source(row)) return
    const id=displayKey(row)
    let list=groups.get(id)
    if(!list) groups.set(id,list=[])
    list.push(row)
    byId.set(row.id,row)
    organize.update(row,id)
    if(row.type==='bonus') extras++
    if(row.sidecarCandidates) sidecars.set(row.id,row)
    for(const relation of row.relations||[]){
      if(!secondary.has(relation.group)) secondary.set(relation.group,new Map())
      secondary.get(relation.group).set(row.id,row)
    }
    classify(row,id,list)
  }
  function classify(row,id,list){
    const file=source(row)
    if(!file) return
    if(list.length===1 || !shelf(types[row.type]).has(id)) shelf(types[row.type]).set(id,list)
    if(isVerified(row)) shelf('Vérifiés').set(id,list)
    if(review(row)) shelf('À identifier').set(id,list)
    if(file.favorite) shelf('Favoris').set(id,list)
    if(file.resume>0) shelf('Reprendre').set(row.id,[row])
    if(row.type==='series' && row.watched) shelf('À suivre').set(id,list)
    if(file.importedAt){
      const at=typeof file.importedAt==='number'?file.importedAt:Date.parse(file.importedAt)
      if(at>0 && at<=Date.now() && at>(shelf('Ajouts récents').get(id)?.at||0)){
        const item={id,at,list}
        shelf('Ajouts récents').set(id,item)
        retainRecent(item)
      }
    }
  }
  function retainRecent(item){
    if(recentTop.length===12 && item.at<=recentTop[11].at) return
    const previous=recentTop.findIndex(other=>other.id===item.id)
    if(previous>=0) recentTop.splice(previous,1)
    let i=recentTop.length
    while(i>0 && recentTop[i-1].at<item.at) i--
    recentTop.splice(i,0,item)
    recentTop.length=Math.min(12,recentTop.length)
  }
  function reset(){
    projectionVersion++
    if(suggestions.size){suggestions.clear();autoStatus.replaceChildren()}
    organize.rebuild([])
    build++
    extras=0
    ambiguous=new Set()
    sidecars=new Map()
    components.clear()
    verifiedSeries.clear()
    byId=new Map()
    groups=new Map()
    shelves=new Map()
    secondary=new Map()
    recentTop=[]
    recentDirty=loading=false
    queryToken++
    queryCache=undefined
    available=false
  }
  const components=new Map(), verifiedSeries=new Set()
  // Read only the current authorised tree. Legacy episode folders can
  // have different stored IDs while belonging to the same series.
  const folderForGrouping=id=>{
    const folder=source({id})
    if(folder?.folder&&!folder.trash&&!folder.trashed&&!folder.pending&&!folder.temporary&&!folder.excluded) return folder
  }
  const componentKey=row=>seriesComponent(row,folderForGrouping)
  function indexComponent(row){
    if(row.removed||!source(row)) return
    const id=componentKey(row)
    if(!id) return
    if(!components.has(id)) components.set(id,new Map())
    components.get(id).set(row.id,row)
    if(row.type==='series'&&isVerified(row)) verifiedSeries.add(id)
    return id
  }
  function rebuild(){
    reset()
    revision=session.revision
    if(closed) return
    available=true
    components.clear()
    verifiedSeries.clear()
    const projected=resolveWorks(rows.filter(row=>source(row)),folderForGrouping)
    const token=build
    let offset=0
    function step(later=false){
      if(token!==build || closed || session.revision!==revision) return
      const start=performance.now()
      while(offset<rows.length){
        const row=rows[offset++]
        indexComponent(row)
        updateRow(projected.get(row.id)||row)
        if(offset%128===0 && performance.now()-start>6) break
      }
      loading=offset<rows.length
      catalogVersion++
      if(loading) setTimeout(()=>step(true),0)
      if(later && !loading&&!background&&!activeRun){
        if(progress.status==='done'&&!bar.hidden){
          status()
        }
        schedule()
        scheduleAutomatic()
      }
    }
    step()
  }
  function schedule(){
    if(home.hidden || closed || detail) return
    if(progress.status==='running' && (tab!=='Accueil' || search.value || filter.selectedIndex ||
      Object.values(facets).some(field=>field.value))) return
    if(!body.querySelector('.mc-card') && groups.size && tab==='Accueil' && !loading && progress.status!=='running'){
      render()
      return
    }
    if(body.contains(document.activeElement) || nav.contains(document.activeElement) ||
      home.querySelector('.mc-config[open],.mc-organize[open]') || home.getBoundingClientRect().top < -120){
      if(body.childElementCount){pendingRender=true;showUpdates();return}
    }

    pendingRender=false
    render()
  }
  function invalidate(delta){
    if(delta==null || !available || revision!==session.revision){
      rebuild()
      return
    }
    if(delta.length){
      organize.invalidate()
      let work=0
      for(const row of delta){
        const before=byId.get(row.id)
        if(before) work+=groups.get(displayKey(before))?.length||0
        if(work>4096 || delta.length>4096) return rebuild()
      }
      catalogVersion++
      if(loading) return rebuild()
      const touched=new Set()
      for(const row of delta){
        const old=byId.get(row.id)
        const previous=old&&componentKey(old)
        if(previous){
          touched.add(previous)
          components.get(previous)?.delete(row.id)
        }
        const current=indexComponent(row)
        if(current) touched.add(current)
        else updateRow(row)
      }
      // Reconsider direct provider links across distinct physical roots as well.
      if([...touched].some(group=>verifiedSeries.has(group))){
        const pool=[]
        for(const group of new Set([...verifiedSeries,...touched])){
          const members=components.get(group)
          if(!members?.size) components.delete(group)
          let verified=false
          for(const row of members?.values()||[]){
            pool.push(row)
            if(row.type==='series'&&isVerified(row)) verified=true
          }
          if(!verified) verifiedSeries.delete(group)
        }
        for(const row of resolveWorks(pool,folderForGrouping).values()){
          const before=byId.get(row.id)
          if(touched.has(componentKey(row))||before?.workIdentity!==row.workIdentity||before?.workConflict!==row.workConflict)
            updateRow(row)
        }
        return
      }
      for(const group of touched){
        const members=components.get(group)
        if(!members?.size){components.delete(group);continue}
        for(const row of resolveWorks(members.values(),folderForGrouping).values()){
          const before=byId.get(row.id)
          if(before?.workIdentity&&before.workIdentity===row.workIdentity&&
             before.workConflict===row.workConflict&&JSON.stringify(before)===JSON.stringify(row)) continue
          updateRow(row)
        }
      }
    }
  }
  let deferred, opening, intents=[], suspending=false, queueTaskId, scannedRevision, initializing=true, quotaSelection

  // Only use live, authorized index fields. Neither the active section nor a
  // mounted card is a condition for an explicitly authorized 24-hour retry.
  function resolveIntent(intent){
    if(!online || closed || suspending || session.locked || session.signal.aborted ||
      !intent || !taskId || intent.taskId!==(queueTaskId||taskId) || !config.providers.includes(intent.provider) ||
      !['tvmaze','wikidata'].includes(intent.provider) || !intent.ids?.length) return false
    const wanted=new Set(intent.ids)
    const list=available && !loading && revision===session.revision?
      intent.ids.map(id=>byId.get(id)):rows.filter(row=>wanted.has(row.id))
    if(list.length!==wanted.size || list.some(row=>!row)) return false
    const lookup=id=>session.catalogEntry?session.catalogEntry(id):actions.index()?.get(id)
    let known=false
    for(const row of list){
      if(!allowed(row) || refusedWork(row) || row.pinned || row.removed || review(row) || row.rejectedGroups?.length ||
        row.type!==intent.kind || key(row)!==intent.groupId) return false
      let file=lookup(row.id)
      if(!file || file.name!==row.name || (file.parent||'')!==(row.parent||'') ||
        (row.size!=null && row.size!==file.size) || (row.revision!=null && row.revision!==file.revision)) return false
      let depth=0
      while(file){
        if(excluded.has(file.parent||'')) return false
        if(!file.parent) break
        if(++depth>256 || !session.hasEntry(file.parent)) return false
        file=lookup(file.parent)
        if(!file) return false
      }
      if(intent.saved){
        if(!creditUrl(intent.saved) || String(intent.saved.id)!==intent.term ||
          intent.saved.provider?.toLowerCase()!==intent.provider) return false
        if(row.editorial){
          if(creditUrl(row.editorial)!==creditUrl(intent.saved) ||
            row.editorial.selectedAt!==intent.saved.selectedAt) return false
          known=true
        }
      }else if(row.editorial || queryTitle(row.type==='music'?row.album:row.title)!==intent.term) return false
    }
    return (!intent.saved||known) && (intent.kind==='series'?intent.provider==='tvmaze':
      ['film','music'].includes(intent.kind) && intent.provider==='wikidata')
  }
  async function connectQueue(){
    if(!opening) opening=resumeSearches(session,{resolve:resolveIntent,change:list=>{
      if(closed) return
      intents=list

    }}).then(async value=>{
      if(closed){await value.close();return}
      deferred=value
      return value
    }).catch(error=>{opening=null;throw error})
    return opening
  }
  async function stopSearches(){
    suspending=true
    clearOnline()
    try{
      const service=deferred || (opening && await opening)
      await service?.cancelAll()
    }finally{suspending=false}
  }
  function stopAutomatic(){
    clearTimeout(automaticTimer)
    automaticController?.abort()
    automaticController=null
    suggestions.clear()
    results.textContent=autoStatus.textContent=''
    runSignature=undefined
  }
  // The provider probe cannot recognize a film that the old parser left
  // unknown. Remember the completed local pass even if the owner rolls back.
  let scannedParser
  function needsReclassification(scope){
    return scannedParser!==parserStamp&&!quotaSelection&&rows.some(row=>{
      if(!legacySource(row)||row.removed||row.rollback||row.personal||row.excluded||row.separated||
         row.veto||row.conflicts?.length||row.rejectedGroups?.length||refusedWork(row)) return false
      const file=source(row)
      return file&&file.name===row.name&&(file.parent||'')===(row.parent||'')&&
        included(row,scope)&&!privateFolder(row)
    })
  }
  function canSchedule(){
    return !initializing&&!activeRun&&!background&&!deferredRun&&progress.status!=='paused'&&
      rescan===undefined&&!refreshing&&scanRoots!==undefined&&owner()&&!loading&&available&&online&&config.automatic&&
      rows.length&&progress.status!=='running'&&!automaticController&&revision===session.revision&&
      !(quotaSelection&&!evaluations.size&&scannedRevision===session.revision)
  }
  function scheduleAutomatic(){
    if(!canSchedule()) return
    const signature=signatureForRun()
    if(signature===runSignature) return
    clearTimeout(automaticTimer)
    automaticTimer=setTimeout(()=>checkAutomatic(signature).catch(actions.report),350)
  }
  // Inspect the same candidates and durable decisions as the actual run.
  // The probe never contacts a provider or reserves a budget.
  async function checkAutomatic(signature){
    if(!canSchedule()||signature===runSignature||signature!==signatureForRun()) return
    runSignature=signature
    const version=projectionVersion
    const current=()=>canSchedule()&&runSignature===signature&&signature===signatureForRun()&&version===projectionVersion
    const {candidates,eligible,scope}=automaticScope(current)
    if(needsReclassification(scope)&&current()) return start(scanRoots,undefined,'auto')
    const result=await autoEnrich({session,evaluations,groups:candidates(),config,allowed:eligible,
      taskId,signal:session.signal,probe:true})
    if(!current()){
      if(runSignature===signature&&!activeRun){runSignature=undefined;scheduleAutomatic()}
      return
    }
    if(result?.pending) await start(scanRoots,undefined,'auto')
  }
  function included(row,scope){
    if(!scope||scope.has('')) return true
    let file=source(row)
    for(let depth=0;file && depth<256;depth++){
      if(scope.has(file.id)) return true
      if(!file.parent || !session.hasEntry(file.parent)) return false
      file=actions.index()?.get(file.parent)
    }
    return false
  }
  function automaticScope(valid,choice){
    const scope=scanRoots===null?null:new Set(scanRoots)
    const eligible=row=>valid() && row && byId.get(row.id)===row && included(row,scope) && source(row) &&
      source(row).name===row.name && (source(row).parent||'')===(row.parent||'') && !privateFolder(row) &&
      !refusedWork(row) && refreshPlan(row).allowed && !review(row) && !row.rejectedGroups?.length
    // Snapshot the keys, because updating a row can remove and reinsert its group.
    const ids=[...groups.keys()]
    function* candidates(){
      if(choice){yield choice.rows;return}
      for(const id of ids){
        if(!valid()) return
        const list=groups.get(id)
        const selected=list?.filter(row=>source(row)&&included(row,scope))
        if(selected?.length) yield selected
      }
    }
    return {eligible,candidates,scope}
  }
  async function runAutomatic(signature,choice){
    if(rescan!==undefined || refreshing || closed || !online || !config.automatic || session.locked ||
      loading || progress.status==='running' || automaticController || revision!==session.revision) return
    runSignature=signature
    if(!choice) suggestions.clear()
    const task=activeRun||operation('choice')
    const controller=automaticController=new AbortController()
    if(!activeRun) status()
    const {signal}=controller
    let linked=0,localTitles=0
    const startedRevision=revision
    const valid=()=>!closed && !signal.aborted && online && config.automatic && startedRevision===session.revision
    const {eligible,candidates,scope}=automaticScope(valid,choice)
    try{
      autoStatus.textContent='Recherche des fiches…'
      const report=(stats,phase='online')=>{
        if(!valid()) return
        const summary=phase==='done'?reportText(stats,linked,localTitles):'Recherche des fiches · '+stats.processed+' / '+stats.total+(stats.total>1?' recherches':' recherche')
        if(phase!=='done') notify(task,'enrich',{...stats,summary:transferSummary({...stats,phase},scanWorks)})
        if(!valid()) return
        autoStatus.textContent=results.textContent=summary
        if(phase!=='done') return
        if(suggestions.size) results.append(' · Choisissez la série dans Médias.')
        for(const [key,entry] of suggestions){
          if(!entry.rows.every(eligible)){suggestions.delete(key);continue}
          const picker=el('details')
          picker.append(el('summary','Choisir la série · '+title(entry.rows[0])))
          for(const candidate of entry.candidates){
            const name=[candidate.name,candidate.year,'TVmaze '+candidate.id].filter(Boolean).join(' · ')
            picker.append(button(name,async()=>{
              if(automaticController || runSignature!==signature || !entry.rows.every(eligible)) return stale()
              suggestions.delete(key)
              await runAutomatic(signature,{rows:entry.rows,id:candidate.id})
            }))
          }
          autoStatus.append(picker)
        }
      }
      const result=await autoEnrich({session,evaluations,confirming:!!choice,groups:candidates(),config,allowed:eligible,taskId,signal,
        reason:row=>!included(row,scope)||privateFolder(row)?'private':undefined,
        choose:(list,candidates)=>{
          if(!list.length || !list.every(eligible)) return null
          if(choice && candidates.some(item=>item.id===choice.id)) return choice.id
          if(suggestions.size<30) suggestions.set(list[0].id,{rows:list.slice(),candidates})
          return null
        },
        progress:report,accept:async(list,item)=>{
          if(!list.length || !list.every(eligible) || choice && choice.id!==item.id) return false
          writingAutomatic=true
          try{
            const {projectEditorial}=await import('./catalog-editorial.js')
            const projected=projectEditorial(list,item)
            const saved=await job.saveAutomatic(projected,()=>list.every(eligible) && current(list))
            if(saved) for(const row of projected){
              linked+=row.editorial.episodes?.length||0
              if(row.episodeTitle && !row.editorial.episodes?.length) localTitles++
            }
            return saved
          }finally{writingAutomatic=false}
        }})
      if(valid()&&evaluations.size) await job.checkpoint({evaluations:[...evaluations]})
      if(result) report(result,'done')
      if(!activeRun&&valid()&&result){
        if(remoteCatalog) await exchange()
        if(await present(valid,task)&&valid()) notify(task,result.errors||result.blocked||result.deferred||result.stopped?'partial':'done',result)
      }
      return result
    }catch{
      if(valid()){
        autoStatus.textContent='Recherche interrompue. Vos fichiers restent disponibles.'
        if(!activeRun) notify(task,'failed')
        return {errors:1}
      }
    }finally{
      if(automaticController===controller){
        automaticController=null
        if(!activeRun&&!closed) status()
        if(pendingRender) schedule()
      }
    }
  }
  let scanWorks, scanRoots, rescan, askConsent=false, decided=false, refreshing=false
  const prompt=el('section','','mc-consent')
  const analysis=el('div','','actions')
  bar.replaceChildren(prompt,analysis)
  function showConsent(){
    if(!askConsent || decided || config.automatic || session.access!=='owner'){
      prompt.hidden=true
      prompt.replaceChildren()
      return
    }
    if(!prompt.childElementCount) consentControls(prompt)
    prompt.hidden=false
    bar.hidden=false
  }
  // Only the coordinator can acknowledge a complete analysis. The trace never
  // stores the display text, source IDs, network addresses or search strings.
  let history=[], lastSync=0, remoteRevision='', preference, lastPhase, appVisible=!home.hidden
  let policyPending=false, sharing, localTimer, channel, pullTimer, background=false, queryPending, detailPending
  const lifetime=new AbortController()
  document.getElementById('catalog-jump')?.addEventListener('click',()=>{
    if(bar.hidden) return
    document.getElementById('transfers').open=false
    bar.focus({preventScroll:true})
    bar.scrollIntoView({block:'start'})
  },{signal:lifetime.signal})
  const phaseLabel=phase=>progressState({phase}).label
  const origins={auto:'Analyse automatique',user:'Analyse demandée',drive:'Modifications du Drive',remote:'Catalogue distant',
    local:'Modification locale',resume:'Reprise',choice:'Choix de fiche'}
  function operation(origin,previous){
    return {id:previous?.id||crypto.randomUUID(),origin,attempt:previous?.attempt||0,
      sequence:0,decoded,started:Date.now(),input:session.revision}
  }
  function notify(run,phase,stats={}){
    if(closed||session.locked||!run||run.cancelled&&phase!=='cancelled') return
    const event={...stats,runId:run.id,origin:run.origin,phase,attempt:run.attempt,sequence:++run.sequence,
      revision:session.revision,generation:projectionVersion}
    if(run.origin==='resume'&&phase==='partial') event.summary=origins.resume+' · '+(event.summary||phaseLabel(phase))
    if(['auto','drive'].includes(run.origin)) event.summary=origins[run.origin]+' · '+(event.summary||phaseLabel(phase))
    const entry={diagnosis:failureSummary(stats),decoded:decoded-run.decoded,at:Date.now(),elapsed:Date.now()-run.started,runId:run.id,origin:run.origin,
      attempt:run.attempt,sequence:run.sequence,phase,input:run.input,output:session.revision,generation:projectionVersion}
    for(const key of ['processed','examined','total','matched','hits','sent','published','received','blocked','added','remaining','works','decoded'])
      if(Number.isSafeInteger(stats[key])) entry[key]=stats[key]
    if(history.at(-1)?.runId===run.id&&history.at(-1).phase===phase) history.pop()
    history.push(entry)
    if(history.length>96) history.shift()
    const changed=lastPhase!==phase
    lastPhase=phase
    if(changed&&run===activeRun&&progress.status==='done'&&['technical','enrich','publish','project','present'].includes(phase)) status()
    actions.mediaProgress?.(event)
  }
  function journal(){
    const report=el('details','','mc-history')
    report.append(el('summary','Journal des opérations'))
    report.ontoggle=()=>{
      if(!report.open) return
      const log=el('ol')
      for(const row of history.slice().reverse()){
        const counters=Object.entries({examined:'fichiers',added:'ajouts',matched:'fiches',hits:'réponses réutilisées',
          published:'publications',received:'lots reçus',remaining:'en attente',blocked:'bloqués',decoded:'images'})
          .filter(([k])=>row[k]!=null).map(([k,label])=>row[k]+' '+label)
        log.append(el('li',[new Date(row.at).toLocaleTimeString('fr-FR'),origins[row.origin],phaseLabel(row.phase),
          row.runId.slice(0,8)+' · essai '+(row.attempt+1)+' · étape '+row.sequence,
          'Drive '+row.input+' → '+row.output,'projection '+row.generation,row.elapsed+' ms',...counters,...(row.diagnosis?[row.diagnosis]:[])].join(' · ')))
      }
      report.replaceChildren(report.firstChild,log)
    }
    return report
  }
  const visible=()=>!home.hidden&&!document.hidden
  function frame(){
    return new Promise(resolve=>{
      let id
      const finish=()=>{
        cancelAnimationFrame(id)
        document.removeEventListener('visibilitychange',finish)
        lifetime.signal.removeEventListener('abort',finish)
        resolve()
      }
      document.addEventListener('visibilitychange',finish,{once:true})
      lifetime.signal.addEventListener('abort',finish,{once:true})
      id=requestAnimationFrame(finish)
    })
  }
  async function present(valid,run){
    while(valid()&&loading&&session.revision===revision) await new Promise(resolve=>setTimeout(resolve,16))
    if(!valid()||session.revision!==revision) return false
    if(!visible()){pendingRender=true;return true}
    let announced=false
    while(valid()&&visible()&&((body.contains(document.activeElement)||nav.contains(document.activeElement))&&
      (detail||document.activeElement.matches('input,textarea,select,[contenteditable=true]'))||
      home.querySelector('.mc-config[open],.mc-organize[open]'))){
      if(!announced){
        announced=true
        notify(run,'present',{summary:'Catalogue enregistré · affichage en attente'})
        status()
      }
      await new Promise(resolve=>setTimeout(resolve,80))
    }
    if(!valid()||session.revision!==revision) return false
    if(!visible()){pendingRender=true;return true}
    clearTimeout(updateTimer)
    const focus=document.activeElement?.dataset.focus
    const scroll=window.scrollY
    const offsets=Array.from(body.querySelectorAll('.mc-episodes,.mc-cast'),rail=>rail.scrollLeft)
    render()
    const version=projectionVersion
    while(valid()&&visible()&&version===projectionVersion&&session.revision===revision){
      const token=queryToken
      if(selection?.error&&center&&selection.version===version) throw Error('Projection indisponible')
      await frame()
      if(token!==queryToken||queryPending===queryToken||detailPending||
        center&&selection?.version===version&&!selection.groups) continue
      if(!valid()||!visible()) break
      body.querySelectorAll('.mc-episodes,.mc-cast').forEach((rail,i)=>{if(i<offsets.length) rail.scrollLeft=offsets[i]})
      if(focus&&document.activeElement===document.body)
        Array.from(home.querySelectorAll('[data-focus]')).find(el=>el.dataset.focus===focus)?.focus({preventScroll:true})
      window.scrollTo(0,scroll)
      await frame()
      if(token===queryToken&&version===projectionVersion&&session.revision===revision&&valid()){
        home.dataset.catalogGeneration=String(version)
        pendingRender=false
        return true
      }
    }
    if(!visible()) pendingRender=true
    return valid()&&!visible()&&session.revision===revision
  }
  const owner=()=>!closed&&!session.locked&&session.access==='owner'
  function cause(error){
    if(error?.code==='denied'||[401,403].includes(error?.status)) return 'Accès au catalogue refusé'
    if(error?.name==='QuotaExceededError'||error?.code==='CATALOG_QUOTA') return 'Stockage local plein'
    if(error?.code==='network'||error?.status===0||error?.status>=500||error?.name==='TypeError') return 'Réseau indisponible'
    return 'Synchronisation à vérifier'
  }
  async function exchange(forcePolicy=false){
    if(!owner()||!job.remoteAvailable||preference===false&&!forcePolicy) return
    const discovery=preference===undefined
    const fresh=discovery&&!rows.length&&!removed.length
    const allow=remoteCatalog||fresh&&session.newVault
    const result=await job.sync(forcePolicy?{shared:remoteCatalog,forcePolicy:true}:
      allow?{shared:true}:{receiveOnly:true})
    if(!owner()||!result) return result
    if(result.shared===true&&fresh){
      await job.checkpoint({remoteCatalog:true})
      preference=remoteCatalog=true
    }
    if(result.shared===false&&remoteCatalog&&!forcePolicy){
      preference=remoteCatalog=false
      await job.checkpoint({remoteCatalog:false})
    }
    if(result.shared){
      lastSync=Date.now()
      remoteRevision=String(result.revision??'')
    }
    if(result.published) channel?.postMessage('published')
    return result
  }
  function receive(origin='remote',force=false){
    force||=policyPending
    if(!owner()||!job.remoteAvailable||activeRun||automaticController||preference===false&&!force) return
    if(sharing) return force?sharing.then(()=>receive(origin,true)):sharing
    const run=operation(origin)
    const valid=()=>owner()&&!activeRun
    clearTimeout(automaticTimer)
    background=true
    sharing=(async()=>{
      try{
        const result=await exchange(force)
        if(force&&result&&policyPending&&result.shared===remoteCatalog){
          await job.checkpoint({policyPending:false})
          policyPending=false
        }
        if(!valid()||!result||!result.received&&!result.published&&!result.blocked&&!result.settingsChanged&&!result.localChanged&&!force) return
        const ready=await present(valid,run)
        if(!valid()) return
        const phase=result.blocked||!ready?'partial':'received'
        finalNote=result.blocked?'Publication partielle · sources en attente de droits':
          !ready?'Catalogue enregistré · affichage en attente':result.received||result.settingsChanged||result.localChanged?'Catalogue reçu du coffre':
          remoteCatalog?'Catalogue publié':'Partage désactivé'
        if(deferredRun?.stage==='waiting') finalNote+=' · '+waitingNote(deferredRun)
        notify(run,phase,{...result,summary:finalNote})
        status()
      }catch(error){
        if(valid()&&(remoteCatalog||force)){
          finalNote=cause(error)+' · synchronisation en attente'
          notify(run,'partial',{summary:finalNote})
          status()
        }
      }finally{
        background=false
        sharing=undefined
        scheduleAutomatic()
      }
    })()
    return sharing
  }
  function scheduleUpload(patch){
    if(activeRun||!owner()||!remoteCatalog||'remoteCatalog' in patch) return
    clearTimeout(localTimer)
    localTimer=setTimeout(()=>receive('local'),250)
  }
  function foreground(){
    if(document.hidden||!owner()) return
    if(pendingRender&&!activeRun&&!background) schedule()
    receive()
  }
  async function openSharing(){
    if(!owner()||!job.remoteAvailable) return
    if(globalThis.BroadcastChannel&&session.connectionId){
      try{
        channel=new BroadcastChannel('guuu-catalog-'+session.connectionId)
        channel.onmessage=event=>{if(event.data==='published') receive()}
      }catch{}
    }
    document.addEventListener('visibilitychange',foreground,{signal:lifetime.signal})
    window.addEventListener('pageshow',foreground,{signal:lifetime.signal})
    pullTimer=setInterval(()=>{if(!document.hidden) receive()},45000)
    await receive()
  }
  let activeRun, queuedRun, retryTimer, deferredRun, followed, remoteCatalog=false, finalNote=''
  const signatureForRun=()=>JSON.stringify([taskId,applied,revision,scanRoots])
  const combine=(a,b)=>a===null||b===null?null:[...new Set([...(a||[]),...b])]
  const alive=run=>!closed&&!session.locked&&activeRun===run&&!run.cancelled
  function waitingNote(run){
    const count=run.remaining
    return (run.dailyBudget?'Analyse en attente du budget local sur 24 h':'Analyse partielle en attente')+(count?' · '+count+(count===1?' recherche reportée':' recherches reportées'):'')+
      (run.retryAt?' · reprise à partir du '+new Date(run.retryAt).toLocaleString('fr-FR'):'')
  }
  function retry(run){
    clearTimeout(retryTimer)
    deferredRun=run
    if(!run||closed||run.dailyBudget&&!config.limits.daily) return
    const delay=Math.max(0,run.retryAt-Date.now())
    retryTimer=setTimeout(()=>{
      if(Date.now()<run.retryAt) return retry(run)
      if(!closed&&!session.locked) start(run.roots,run).catch(actions.report)
    },Math.min(delay,2147483647))
  }
  function reconnect(){
    if(deferredRun?.network && !activeRun && !closed&&!session.locked)
      start(deferredRun.roots,deferredRun).catch(actions.report)
    else receive()
  }
  window.addEventListener('online',reconnect)
  function start(roots,previous,origin=previous?'resume':'user'){
    if(closed||session.locked) return
    roots=roots===null?null:[...new Set(roots)].sort()
    if(activeRun){
      if(JSON.stringify(roots)!==JSON.stringify(activeRun.roots)){
        queuedRun=queuedRun===undefined?roots:combine(queuedRun,roots)
        // Persist a pending scope even if the vault closes during network I/O.
        job.checkpoint({queuedRoots:queuedRun}).catch(actions.report)
      }
      return activeRun.promise
    }
    const run=activeRun={...operation(origin,previous),roots}
    run.promise=execute(run).catch(error=>{
      if(!alive(run)) return
      finalNote='Analyse interrompue · '+cause(error)
      progress={...progress,status:'paused',error:finalNote}
      notify(run,'failed',{summary:finalNote})
      status()
      actions.report()
    }).finally(()=>{
      if(activeRun!==run) return
      activeRun=undefined
      if(!run.cancelled&&lastPhase==='done'&&!deferredRun&&queuedRun===undefined) scheduleAutomatic()
      if(queuedRun!==undefined){
        const next=queuedRun
        queuedRun=undefined
        return start(next)
      }
    })
    return run.promise
  }
  async function abandon(){
    if(activeRun){activeRun.inspection?.abort();activeRun.cancelled=true;notify(activeRun,'cancelled')}
    else notify(operation('user'),'cancelled')
    queuedRun=undefined
    retry()
    stopAutomatic()
    finalNote=''
    await job.cancel()
    await job.checkpoint({analysisRun:null,queuedRoots:undefined,automaticRoots:undefined})
    scanRoots=undefined
  }
  async function execute(run){
    stopAutomatic()
    clearTimeout(rescan)
    rescan=undefined
    const roots=run.roots
    const pending=deferredRun
    quotaSelection=undefined
    retry()
    scanWorks=undefined
    scanRoots=roots
    finalNote=''
    askConsent=session.access==='owner' && !decided && !config.automatic
    showConsent()
    const checkpoint=(stage,patch={})=>job.checkpoint({...patch,analysisRun:{
      id:run.id,roots:combine(pending?.roots,roots),stage,revision:session.revision,attempt:run.attempt,version:1}})
    notify(run,'sync')
    if(sharing) await sharing
    if(!alive(run)) return
    // A user-initiated selection has its own budget. A resumed selection,
    // a Drive refresh or a consent change must keep the original ledger.
    const newSelection=run.origin==='user'&&!pending&&progress.status!=='paused'&&online
    const metadataTaskId=newSelection?crypto.randomUUID():taskId
    // A separate deferred proposal keeps the consent and credits that
    // created it, even after a later selection starts its own analysis.
    const queuedTask=intents.length?(queueTaskId||taskId):undefined
    await checkpoint('sync',{queuedRoots:queuedRun,metadataTaskId,queueTaskId:queuedTask})
    queueTaskId=queuedTask
    if(newSelection) taskId=metadataTaskId
    const snapshot=await session.refreshCatalogIndex?.()
    if(!alive(run)) return
    let network=!!snapshot?.partial
    if(network&&!snapshot.at&&!actions.index()?.size){
      const waiting={id:run.id,roots:combine(pending?.roots,roots),stage:'waiting',network,
        attempt:run.attempt+1,retryAt:Date.now()+Math.min(900000,15000*2**Math.min(6,run.attempt))}
      await job.checkpoint({analysisRun:waiting})
      if(!alive(run)) return
      retry(waiting)
      finalNote='Analyse partielle · En attente du premier instantané du Drive'
      progress={status:'done',partial:true,processed:0,roots}
      status()
      notify(run,'partial',{summary:finalNote})
      return
    }
    let problem='',blocked=0,published=0,received=0
    const reconcile=async()=>{
      if(!network&&owner()&&preference!==false){
        try{
          const info=await exchange()
          if(!info) return
          blocked=info.blocked||0
          published+=info.published||0
          received+=info.received||0
        }catch(error){
          if(!remoteCatalog) return
          problem=cause(error)
          if(problem==='Réseau indisponible') network=true
        }
      }
    }
    const cache=async mode=>{
      const allowed=()=>alive(run)&&owner()&&remoteCatalog&&online&&config.automatic&&!network
      if(allowed()) await syncKnowledge(session,{mode,allowed,providers:config.providers}).catch(()=>{})
    }
    await reconcile()
    if(!alive(run)) return
    const beforeSagas=sagaSnapshot()
    notify(run,'inventory')
    // A one-off selection of files must never subscribe its parent folder.
    const folders=roots?.filter(id=>!id||actions.index()?.get(id)?.folder)
    if(roots===null||folders.length) followed=combine(followed,roots===null?null:folders)
    await checkpoint('inventory',{automaticRoots:roots,followedRoots:followed})
    if(!alive(run)) return
    const baseline={series:new Set(),episodes:new Set()}
    scanSummary(rows,actions.index(),roots,allowed,false,baseline)
    await job.start(roots)
    if(!alive(run)) return
    if(progress.status!=='done'){notify(run,progress.error?'failed':'paused');return}
    const ready=async()=>{
      while(alive(run)&&loading&&session.revision===revision) await new Promise(resolve=>setTimeout(resolve,16))
    }
    await ready()
    if(!alive(run)) return
    const generation=revision
    let stats
    if(online&&config.automatic&&groups.size&&session.access==='owner'&&!network){
      notify(run,'enrich')
      await checkpoint('enrich')
      await cache('import')
      if(!alive(run)) return
      stats=await runAutomatic(signatureForRun())
    }
    if(!alive(run)) return
    let unmeasured=0
    if(run.origin==='user'&&owner()&&!network&&typeof session.chunks==='function'){
      const scope=roots===null?null:new Set(roots)
      const current=()=>alive(run)&&owner()&&session.revision===generation
      const eligible=row=>current()&&allowed(row)&&included(row,scope)&&!privateFolder(row)&&!row.personal&&
        !row.excluded&&!row.partial&&!row.removed&&!row.formatConflict&&!row.conflicts?.length&&source(row)?.name===row.name&&
        source(row).size===row.size&&(source(row).parent||'')===(row.parent||'')
      const videos=rows.filter(row=>row.technical?.version!==1&&Number.isSafeInteger(row.size)&&row.size>=1024&&
        /\.(mkv|webm|mp4|mov|m4v|avi)$/i.test(row.name)&&eligible(row))
      unmeasured=videos.length
      const controller=run.inspection=new AbortController()
      const stop=()=>controller.abort()
      lifetime.signal.addEventListener('abort',stop,{once:true})
      let failures=0,processed=0
      try{
        for(let i=0;i<videos.length&&current()&&failures<3;i+=12){
          const batch=[]
          for(const row of videos.slice(i,i+12)){
            if(!eligible(row)||failures>=3) break
            notify(run,'technical',{processed,total:videos.length,summary:'Pistes vidéo · '+processed+' / '+videos.length})
            const timeout=setTimeout(stop,30000)
            try{
              const technical=await inspectVideo(session,row,controller.signal)
              if(technical.width||technical.audio.length||technical.subtitles.length) batch.push({row,technical})
              failures=0
            }catch(error){
              // A damaged header must not prevent inspection of the next video.
              failures=controller.signal.aborted?3:error.code==='HEADER'||error instanceof RangeError?0:failures+1
            }
            finally{clearTimeout(timeout)}
            processed++
          }
          if(batch.length&&current()&&await job.saveAutomatic(batch.map(({row,technical})=>({...row,technical})),
            ()=>batch.every(({row})=>eligible(row)&&byId.get(row.id)===row))) unmeasured-=batch.length
          await ready()
        }
      }finally{lifetime.signal.removeEventListener('abort',stop)}
    }
    if(!alive(run)) return
    notify(run,'publish')
    await checkpoint('publish')
    if(!alive(run)) return
    await reconcile()
    if(stats?.sent) await cache('export')
    if(!alive(run)) return
    notify(run,'project',{published,received,blocked})
    await ready()
    if(!alive(run)) return
    const sagas=sagaDelta(beforeSagas,sagaSnapshot())
    notify(run,'present')
    const shown=await present(()=>alive(run),run)
    if(!alive(run)) return
    const changed=!shown||generation!==session.revision
    const postponed=stats?.deferred??Math.max(0,(stats?.errors||0)-(stats?.blocked||0))
    const delayed=network||changed||postponed>0
    const incomplete=!!(delayed||progress.partial||stats?.blocked||stats?.stopped||problem||blocked||queuedRun!==undefined)
    const date=snapshot?.at?new Date(snapshot.at).toLocaleString('fr-FR'):'date inconnue'
    const after={series:new Set(),episodes:new Set()}
    scanSummary(rows,actions.index(),roots,allowed,false,after)
    const growth=(key,label)=>{
      let added=0
      for(const identity of after[key]) if(!baseline[key].has(identity)) added++
      return '+'+added+' '+label+(added>1?'s':'')
    }
    const note=[incomplete?'Analyse partielle':'Analyse terminée',
      remoteCatalog?(network||blocked||problem?'Publication en attente':'Publication confirmée'):'Catalogue local',
      unmeasured?'En-têtes vidéo non lus · '+unmeasured:'',
      problem,blocked?blocked+' lot(s) en attente de droits':'',sagas,
      snapshot?'Instantané du Drive · '+date:'',
      growth('series','série'),growth('episodes','épisode'),
      network?'Synchronisation en attente':'',
      postponed?postponed+(postponed===1?' recherche reportée':' recherches reportées'):'',
      stats?.blocked?stats.blocked+(stats.blocked===1?' recherche bloquée':' recherches bloquées'):'',
      !online||!config.automatic?'Enrichissement en ligne désactivé':''].filter(Boolean).join(' · ')
    // Only a purely local delay may be advanced by a budget change.
    const dailyBudget=!!stats?.dailyBudget&&!network&&!changed&&!stats.stopped&&
      !stats.errors&&(postponed===stats.dailyDeferred||(!config.limits.daily&&!postponed))
    const next=delayed||dailyBudget?{dailyBudget,id:run.id,remaining:postponed,roots:combine(pending?.roots,roots),stage:'waiting',network,
      revision:session.revision,version:1,attempt:run.attempt+1,
      retryAt:dailyBudget&&!config.limits.daily?0:Math.max(stats?.retryAt||0,Date.now()+(changed?1800:Math.min(900000,15000*2**Math.min(6,run.attempt))))}:undefined
    const waiting=next||((pending&&pending.id!==run.id&&JSON.stringify(pending.roots)!==JSON.stringify(roots))?pending:undefined)
    const exhausted=Object.values(stats?.failures||{}).some(f=>f.groupBudget||f.taskBudget)
    const offer=exhausted&&!waiting&&config.limits.group>0&&config.limits.task>0&&config.limits.providers>0
    if(!waiting&&!changed&&!network){
      scannedRevision=generation
      if(!progress.partial) scannedParser=parserStamp
    }
    await job.checkpoint({analysisRun:waiting||null,lastSync,remoteRevision,scannedRevision,scannedParser,
      quotaSelection:offer?{roots}:null})
    if(!alive(run)) return
    retry(waiting)
    if(queuedRun!==undefined) return
    const stale=changed||generation!==session.revision
    quotaSelection=offer&&!stale?{roots}:undefined
    finalNote=stale?'Analyse partielle · nouvelle révision du Drive':note
    if(stats?.dailyBudget){
      try{
        const usage=await dailyUsage(config.limits.daily)
        if(!alive(run)) return
        finalNote+=' · '+budgetText(usage,false)
      }catch{if(!alive(run)) return}
    }
    if(waiting?.retryAt) finalNote+=' · Nouvel essai à partir du '+new Date(waiting.retryAt).toLocaleString('fr-FR')
    const summary=stats?transferSummary({...stats,phase:'done'},scanWorks):[scanWorks!=null?scanWorks+' œuvre(s) en local':'',progress.processed+' fichiers'].filter(Boolean).join(' · ')
    notify(run,incomplete||stale?'partial':'done',{...stats,works:scanWorks,published,received,
      added:progress.counts?.added,remaining:postponed+blocked,summary:summary+' · '+finalNote})
    if(failureSummary(stats)) finalNote+=' · '+failureSummary(stats)
    status()
  }
  const job=createJob(session,{onLocalCommit:scheduleUpload,onError:actions.report,onChange:data=>{
    if(closed) return
    const scanning=progress.status==='running'
    rows=data.rows
    if(!available&&data.state?.evaluations) evaluations=new Map(data.state.evaluations)

    removed=(data.removed||[]).filter(row=>!row.rollback)
    rules=(data.state?.folderRules||[]).filter(rule=>rule.parent && session.hasEntry(rule.parent))
    scannedParser=data.state?.scannedParser
    policyPending=!!data.state?.policyPending
    preference=data.state?.remoteCatalog
    remoteCatalog=preference===true
    if(!lastSync){lastSync=data.state?.lastSync||0;remoteRevision=data.state?.remoteRevision||''}
    if(followed===undefined){
      const prior=data.state?.automaticRoots
      followed=data.state?.followedRoots!==undefined?data.state.followedRoots:
        prior===null?null:prior?.filter(id=>!id||actions.index()?.get(id)?.folder)
    }
    if(!available){
      scannedRevision=data.state?.scannedRevision
      quotaSelection=data.state?.quotaSelection
      deferredRun=data.state?.analysisRun||undefined
      if(deferredRun?.stage==='waiting') finalNote=waitingNote(deferredRun)
      if(data.state?.queuedRoots!==undefined)
        deferredRun={...deferredRun,roots:combine(deferredRun?.roots,data.state.queuedRoots),retryAt:0}
    }
    progress=data.progress
    excluded=new Set(data.state?.excludedFolders||[])
    undo=(data.state?.undo||[]).filter(op=>op.before.every(allowed))
    config=settings(data.state?.onlineConfig||{profile:'standard'},availableServices)
    if(taskId!==data.state?.metadataTaskId) stopAutomatic()
    taskId=data.state?.metadataTaskId
    queueTaskId=data.state?.queueTaskId
    commonsChoice=data.state?.commonsChoice
    decided=data.state?.consentChosen===true
    if(scanRoots===undefined && (data.state?.automaticRoots===null || Array.isArray(data.state?.automaticRoots)))
      scanRoots=data.state.automaticRoots
    online=config.enabled && typeof taskId==='string' && !!taskId
    config.enabled=online
    if(personalAxes!==(data.state?.localAxes||emptyAxes)){
      personalAxes=data.state?.localAxes||emptyAxes
      organize.rebuild(groups.values())
    }
    savedViews=data.state?.savedViews||[]
    if(!applied || savedSignature!==JSON.stringify(savedViews)){displayViews();savedSignature=JSON.stringify(savedViews)}
    const policy=JSON.stringify(config)
    if(applied!==policy){
      stopAutomatic()
      clearOnline()
      configureOnline(session,config)
      applied=policy
    }
    updateRefusals(data.delta)
    invalidate(data.delta)
    if(intents.length) deferred?.wake().catch(()=>{if(!closed) actions.report()})
    if(background&&!activeRun) return
    if(writingAutomatic && data.delta?.length && data.delta.every(row=>row.editorial?.automatic)){
      pendingRender=true
      return
    }
    status()
    if(progress.status==='running'){
      stopAutomatic()
      notify(activeRun,'inventory',{examined:progress.processed,total:progress.total})
      if(!body.querySelector('.mc-card') && groups.size && tab==='Accueil' && !search.value && !filter.selectedIndex && !timer) schedule()
      else if(!body.querySelector('.mc-card')) timer??=setTimeout(()=>{timer=null;schedule()},450)
    }else{
      clearTimeout(timer)
      timer=null
      if(activeRun&&!scanning) return
      scheduleAutomatic()
      if(scanning && !refreshing && !detail && !home.hidden && !loading && window.scrollY<100) render()
      else if(scanning || refreshing) schedule()
      else render()
    }
  }})
  function button(label,fn,cls=''){
    const b=el('button',label,cls)
    b.type='button'
    b.onclick=async()=>{try{if(!closed) await fn()}catch{if(!closed) actions.report()}}
    return b
  }
  function localSummary(breakdown=false){
    return scanSummary(byId.values(),actions.index(),progress.roots,allowed,breakdown)
  }
  function folderReport(){
    const report=el('details','','mc-scan-folders')
    report.append(el('summary','Détail par dossier'))
    report.ontoggle=()=>{
      if(!report.open||!report.isConnected||closed||session.locked||revision!==session.revision) return
      const {folders}=localSummary(true)
      const list=el('ul')
      report.replaceChildren(report.firstChild,list)
      if(!folders.size) list.append(el('li','Aucun sous-dossier accessible.'))
      const ordered=[...folders].sort((a,b)=>a[1].name.localeCompare(b[1].name,'fr',{numeric:true}))
      let offset=0
      const next=button('Afficher la suite',append)
      function append(){
        if(closed||session.locked||revision!==session.revision) return
        next.remove()
        for(const [id,part] of ordered.slice(offset,offset+50)){
          const item=el('li')
          const titles=[...part.works.values()].slice(0,3)
          if(part.works.size>3) titles.push('+'+(part.works.size-3))
          if(part.unknown) titles.push(unidentified(part.unknown))
          if(part.bonus) titles.push(part.bonus+' bonus')
          item.append(el('strong',part.name),el('span',titles.join(' · ')||'Aucune source classée'))
          if(actions.reveal) item.append(button('Dans Fichiers',()=>{
            const file=actions.index()?.get(id)
            if(file&&allowed(file)&&session.revision===revision) actions.reveal(file)
          }))
          list.append(item)
        }
        offset+=50
        if(ordered.length>offset) report.append(next)
      }
      append()
    }
    return report
  }
  function reasons(){
    const report=el('details','','mc-scan-reasons')
    report.append(el('summary','Fichiers à vérifier et exclusions'))
    report.ontoggle=()=>{
      if(!report.open||closed||session.locked||revision!==session.revision) return
      const list=el('ul'),scope=progress.roots===null?null:new Set(progress.roots)
      const live=actions.index()
      const iterator=live.values()
      const withdrawn=new Set(removed.map(row=>row.id))
      const more=button('Afficher la suite',append)
      report.replaceChildren(report.firstChild,list)
      function append(){
        if(!report.isConnected||closed||session.locked||revision!==session.revision) return
        more.remove()
        let shown=0
        for(let i=0;i<2000&&shown<40;i++){
          const {done,value:file}=iterator.next()
          if(done){
            if(!list.childElementCount) list.append(el('li','Aucun motif à signaler.'))
            return
          }
          if(file.folder||!allowed(file)||!included(file,scope)) continue
          const row=byId.get(file.id)
          const reason=withdrawn.has(file.id)?'Retrait volontaire':
            file.excluded||file.pending||file.temporary?'Source exclue ou en attente':
            file.partial?'Source incomplète':!row?'Annexe ou format non classé':
            row.conflicts?.length?'Décisions en conflit':refusedWork(row)?'Recherche refusée':
            privateFolder(row)?'Dossier privé':row.review||row.type==='unknown'?row.reason||'À identifier':''
          if(reason){list.append(el('li',file.name+' · '+reason));shown++}
        }
        report.append(more)
      }
      append()
    }
    return report
  }
  function status(){
    const {status,processed,total,partial}=progress
    bar.hidden=(!status||status==='idle')&&!finalNote&&!activeRun
    const busy=automaticController||activeRun&&!finalNote
    bar.dataset.status=busy?'running':finalNote&&lastPhase?lastPhase:status||'idle'
    if(status!=='done') bar.removeAttribute('data-expanded')
    const line=el('div','','actions')
    const summary=el('strong',({running:'Analyse en cours',paused:'Analyse suspendue',done:busy?(lastPhase==='present'?'Catalogue enregistré · affichage en attente':phaseLabel(lastPhase)||'Analyse en cours'):finalNote||'Catalogue local'}[status]||finalNote||'Médias')+
      ' · '+(processed||0)+(total!=null && !partial?' / '+total:'')+' fichiers examinés'+(partial?' · Couverture partielle':''))
    summary.setAttribute('role','status')
    if(progress.error) summary.append(' · '+progress.error)
    if(status==='done'){
      if(progress.counts&&!loading&&revision===session.revision){
        const local=localSummary()
        scanWorks=local.works
        summary.append(' · '+local.works+' œuvre'+(local.works>1?'s':'')+' en local'+
          (local.series?' dont '+local.series+' série'+(local.series>1?'s':''):'')+
          (local.episodes?' · '+local.episodes+' épisode'+(local.episodes>1?'s':''):'')+
          (local.unknown?' · '+unidentified(local.unknown):'')+(local.bonus?' · '+local.bonus+' bonus':''))
      }
      const expanded=bar.hasAttribute('data-expanded')
      const toggle=button(expanded?'Réduire':'Bilan',()=>{
        bar.toggleAttribute('data-expanded',!expanded)
        refreshStatus()
      },'mc-report-toggle')
      toggle.setAttribute('aria-expanded',String(expanded))
      line.append(toggle)
      reduced=false
    }
    line.append(summary,button(reduced?'Développer':'Réduire',()=>{reduced=!reduced;refreshStatus()},'mc-reduce'))
    if(!reduced){
      if(status==='running') line.append(button('Suspendre',()=>{job.pause();return job.checkpoint({analysisRun:{roots:progress.roots,stage:'paused'}})}))
      if(status==='paused') line.append(button('Reprendre',()=>start(progress.roots,undefined,'resume')))
      if(['running','paused'].includes(status)||activeRun&&!finalNote||deferredRun){
        const stop=button('Arrêter l’analyse',abandon)
        stop.title='Les métadonnées déjà enregistrées seront conservées.'
        stop.setAttribute('aria-description',stop.title)
        line.append(stop)
      }else line.append(button('Fermer',()=>{bar.hidden=true}))
      if(quotaSelection&&!busy&&!deferredRun&&online&&config.automatic&&owner()){
        const selection=quotaSelection
        line.append(button('Nouvelle analyse de cette sélection',()=>{
          if(quotaSelection===selection&&!activeRun&&owner()) return start(selection.roots)
        }))
      }
      if(home.hidden) line.append(button('Voir dans Médias',actions.show,'mc-show'))
    }
    if(!reduced && progress.counts){
      const c=progress.counts
      if(status==='done'){
        if(!online || !config.automatic) results.textContent='Classement local uniquement · recherches en ligne désactivées.'
        line.append(results)
        const labels={added:'nouveaux',reused:'réutilisés',moved:'déplacés',modified:'modifiés',conflicts:'conflits',removed:'retirés',reclassified:'reclassés'}
        const changes=Object.entries(labels).filter(([k])=>Number.isSafeInteger(c[k])).map(([k,label])=>c[k]+' '+label)
        if(changes.length) line.append(el('small','Classement local · '+changes.join(' · ')))
        if(!loading) line.append(reasons())
        if(!loading&&progress.roots?.length===1&&actions.index()?.get(progress.roots[0])?.folder)
          line.append(folderReport())
      }
      line.append(el('small','Inventaire local · '+c.classified+' classés · '+c.review+' à vérifier · '+c.unknown+' de type inconnu (y compris hors catalogue) · '+c.auxiliary+' annexes · '+c.ignored+' écartés · '+c.errors+(c.errors===1?' erreur locale':' erreurs locales')))
    }

    if(!reduced&&history.length) line.append(journal())
    if(lastSync&&!reduced) line.append(el('small','Dernière synchronisation · '+new Date(lastSync).toLocaleString('fr-FR')+
      (remoteRevision?' · révision '+remoteRevision.slice(0,12):'')))
    const active=analysis.contains(document.activeElement)?document.activeElement.textContent:null
    analysis.replaceChildren(...line.childNodes)
    showConsent()
    if(active) Array.from(analysis.querySelectorAll('button')).find(item=>item.textContent===active)?.focus({preventScroll:true})
  }
  const refreshStatus=status
  const search=el('input'), nav=el('div','','actions mc-nav'), body=el('div','','mc-body')
  nav.setAttribute('role','navigation')
  nav.setAttribute('aria-label','Rubriques de la médiathèque')
  body.addEventListener('keydown',event=>{
    const card=event.target.closest('.mc-card')
    if(!card || event.altKey || event.ctrlKey || event.metaKey) return
    const direction={ArrowRight:'nextElementSibling',ArrowLeft:'previousElementSibling'}[event.key]
    if(direction && card[direction]){
      event.preventDefault()
      card[direction].focus()
    }
  })
  search.type='search'
  search.placeholder='Titre, artiste, album, année…'
  search.setAttribute('aria-label','Rechercher dans la médiathèque')
  search.oninput=()=>{detail=null;page=0;render()}
  const filter=el('select')
  filter.setAttribute('aria-label','Filtrer la médiathèque')
  for(const name of ['Tous les fichiers','En cours','Favoris','Classement manuel','À vérifier','HD mesurée','4K mesurée']) filter.add(new Option(name,name))
  filter.onchange=()=>{detail=null;page=0;render()}
  const advanced=el('details'), criteria=el('div','','mc-edit')
  advanced.append(el('summary','Filtres de bibliothèque'),criteria)
  const facets={}, fileMode=el('input')
  fileMode.type='checkbox'
  const mode=el('label','Par fichier')
  mode.prepend(fileMode)
  fileMode.onchange=()=>{detail=null;page=0;render()}
  advanced.append(el('small','Séparez les valeurs par une virgule pour accepter plusieurs possibilités. Saisissez ? pour les données inconnues. Chaque version doit remplir tous les critères.'))
  criteria.append(mode)
  for(const [id,label] of Object.entries({folder:'Dossier',genre:'Genre',language:'Langue',original:'Langue éditoriale',quality:'Résolution mesurée',provider:'Fournisseur',year:'Année',country:'Pays',edition:'Édition',hint:'Indication du nom'})){
    const field=el('input'), wrapper=el('label',label)
    field.type='search'
    field.maxLength=100
    field.oninput=()=>{detail=null;page=0;render()}
    facets[id]=field
    wrapper.append(field)
    criteria.append(wrapper)
  }
  function resetFilters(){
    for(const field of Object.values(facets)) field.value=''
    filter.selectedIndex=0
    fileMode.checked=false
  }
  criteria.append(button('Effacer les filtres',()=>{resetFilters();change(tab)}))
  const organize=organizer({el,button,source,play,enqueue:enqueuePlayback,
    localAxes:()=>personalAxes,
    async saveAxes(localAxes,list){
      if(pendingSave || !list.every(allowed) || !current(list)) return stale()
      pendingSave=true
      try{
        await job.save([],{localAxes})
        if(!closed){detail=null;render()}
      }finally{pendingSave=false}
    },
    refresh(){detail=null;page=0;lastCard=null;render()},
    saveView(){advanced.open=true;saved.querySelector('input')?.focus()}})
  let savedSignature
  const saved=el('div','','actions')
  function displayViews(){
    saved.replaceChildren()
    const label=el('label','Nom de la collection dynamique'), name=el('input')
    name.maxLength=80
    label.append(name)
    const shareLabel=el('label'),share=el('input')
    share.type='checkbox'
    shareLabel.append(share,' Partager cette vue avec mes appareils')
    if(remoteCatalog) saved.append(shareLabel)
    saved.append(label,button('Enregistrer cette vue',async()=>{
      const title=name.value.trim()
      if(!title){name.focus();return}
      const item={title,...(remoteCatalog&&share.checked?{shared:true}:{}),organization:organize.state,tab,term:search.value.slice(0,200),filter:filter.value,perFile:fileMode.checked,
        facets:Object.fromEntries(Object.entries(facets).map(([id,input])=>[id,input.value]))}
      const others=savedViews.filter(v=>v.title!==title)
      name.setCustomValidity(others.length>=100?'Supprimez une vue avant d’en ajouter une autre.':'')
      name.oninput=()=>name.setCustomValidity('')
      if(name.reportValidity()) await job.save([],{savedViews:[item,...others]})
    }))
    if(!savedViews.length) return
    const list=el('select')
    list.setAttribute('aria-label','Collections dynamiques')
    for(const entry of savedViews) list.add(new Option(entry.title,entry.title))
    saved.append(list,button('Ouvrir cette vue',()=>{
      const entry=savedViews.find(item=>item.title===list.value)
      if(!entry) return
      search.value=entry.term
      filter.value=entry.filter
      fileMode.checked=entry.perFile
      for(const [id,input] of Object.entries(facets)) input.value=entry.facets[id]||''
      tab=entry.tab||'Bibliothèque'
      organize.apply(entry.organization||{})
    }),button('Supprimer cette vue',()=>job.save([],{savedViews:savedViews.filter(item=>item.title!==list.value)})))
  }
  advanced.append(saved)
  const toolbar=el('div','','mc-tools'), categories=el('div','','mc-tabs')

  const updates=button('Afficher les nouveautés',()=>render(),'mc-updates')
  updates.hidden=true
  let updateTimer
  function showUpdates(){
    updates.hidden=false
    clearTimeout(updateTimer)
    updateTimer=setTimeout(()=>{
      if(closed||!pendingRender||home.hidden||body.contains(document.activeElement)||
         nav.contains(document.activeElement)||home.querySelector('.mc-config[open],.mc-organize[open]')) return
      const y=window.scrollY
      const offsets=Array.from(body.querySelectorAll('.mc-episodes,.mc-cast'),rail=>rail.scrollLeft)
      render()
      body.querySelectorAll('.mc-episodes,.mc-cast').forEach((rail,i)=>{rail.scrollLeft=offsets[i]||0})
      window.scrollTo(0,y)
    },600)
  }
  advanced.insertBefore(filter,criteria)
  toolbar.append(search,advanced)
  const management=el('div','','mc-tools mc-management')
  management.append(organize.panel)
  const shortcuts=el('div','','mc-shortcuts')
  home.replaceChildren(categories,toolbar,updates,body,management,nav,autoStatus,shortcuts)
  let managing=false
  const browse=createBrowser({playSaga,home,body,button,el,source,opaque,art,representative,title,types,render,signal:session.signal,
    folderById:id=>!excluded.has(id) && source({id}),
    visit(id,legacy){
      detail=id
      managing=!!legacy
      tab=legacy||'Accueil'
      page=0
      lastCard=null
      render()
    }})
  home.addEventListener('focusout',()=>{
    if(pendingRender) queueMicrotask(()=>{if(pendingRender) detail?showUpdates():schedule()})
  },{signal:session.signal})
  home.addEventListener('toggle',event=>{
    if(pendingRender&&!event.target.open&&event.target.matches('.mc-config,.mc-organize')) showUpdates()
  },{capture:true,signal:session.signal})
  function change(name){
    if(name!=='Accueil') managing=true
    organize.reset()
    body.classList.remove('mc-compact')
    tab=name;detail=null;page=0;lastCard=null;render()
  }
  function current(list){
    return list.every(row=>allowed(row) && JSON.stringify(row)===JSON.stringify(row.removed?removed.find(item=>item.id===row.id):byId.get(row.id)))
  }
  function stale(){
    const warning=el('p','Le classement a changé. Vérifiez la fiche avant de recommencer.')
    warning.setAttribute('role','alert')
    nav.append(warning)
  }
  async function save(next,previous,patch={}){
    if(!next.length || pendingSave || !next.every(allowed) || !current(previous)) return stale()
    // Bounded, encrypted and local. Replaying a stale operation must never overwrite a later choice.
    const history=undo.slice(-9)
    if(previous.length<=200 && !previous.some(row=>row.conflicts?.length)){
      history.push({before:previous,after:next,...(patch.folderRules?
        {rulesBefore:rules,rulesAfter:patch.folderRules}:{})})
      while(history.length && (history.reduce((n,op)=>n+op.before.length,0)>200 ||
        JSON.stringify(history).length>300000)) history.shift()
    }else history.length=0
    pendingSave=true
    try{
      await job.save(next,{...patch,undo:history})
      if(!closed){detail=null;render()}
    }finally{pendingSave=false}
  }
  async function revert(){
    const op=undo.at(-1)
    if(!op || pendingSave || !current(op.after)) return stale()
    if(op.rulesAfter && JSON.stringify(op.rulesAfter)!==JSON.stringify(rules)) return stale()
    pendingSave=true
    try{
      await job.save(op.before,{undo:undo.slice(0,-1),...(op.rulesBefore?{folderRules:op.rulesBefore}:{})})
      if(!closed){detail=null;render()}
    }finally{pendingSave=false}
  }
  function credit(item){
    if(!['Wikidata','TVmaze'].includes(item.provider)){
      const parent=el('span')
      renderAdditionalCredit(parent,item)
      return parent
    }
    const link=el('a',item.provider==='Wikidata'?'Wikidata · CC0':'TVmaze · CC BY-SA')
    link.href=creditUrl(item)
    link.target='_blank'
    link.rel='noopener noreferrer'
    return link
  }
  async function forget(list,field){
    if(!current(list)) return stale()
    art.clear()
    clearOnline()
    await job.save(list.map(row=>{
      const next={...row}
      delete next[field]
      return next
    }),{undo:[]})
  }
  function related(value){
    search.value=value
    resetFilters()
    change('Bibliothèque')
  }
  function showArtist(name){
    const entries=rows.filter(row=>source(row) && row.type==='music' && row.artist===name)
    if(!entries.length) return
    const first=entries[0], item=first.artistEditorial
    const subject={...first,editorial:item}
    clearOnline()
    art.clear()
    const info=el('div'), panel=el('div')
    body.replaceChildren(button('← Artistes',()=>change('Artistes')),el('h3',name),info,panel)
    if(creditUrl(item)){
      biography(info,item)
      info.append(el('p',item.summary||''),credit(item),
        button('Retirer la biographie',()=>forget(entries,'artistEditorial')))
      art.show(info,subject,'work')
    }
    const albums=new Map()
    for(const row of entries){
      const id=key(row)
      if(!albums.has(id)) albums.set(id,row)
    }
    const grid=el('div','','mc-grid')
    body.append(el('h3','Discographie · '+albums.size),grid)
    const available=[...albums.values()].sort(compareRows)
    let offset=0
    const more=button('Voir plus',append)
    function append(){
      more.remove()
      for(const row of available.slice(offset,offset+24)){
        const card=button('',()=>{detail=displayKey(row);render()},'mc-card')
        card.dataset.type='music'
        const cover=el('b',title(row))
        card.append(cover,el('small',[row.year,row.edition,row.compilation?'Compilation':''].filter(Boolean).join(' · ')))
        grid.append(card)
        art.show(cover,row,'work')
      }
      offset+=24
      if(offset<available.length) body.append(more)
    }
    append()
  }
  function biography(node,item){
    if(!item?.biography) return
    const credit=wikipediaCredit(item)
    if(credit) node.append(el('p',item.biography),credit)
  }
  function information(row){
    const item=row.editorial, panel=el('details'), facts=el('dl','','mc-facts')
    panel.append(el('summary','Informations et sources'))
    function fact(label,value){
      if(Array.isArray(value)) value=value.filter(v=>typeof v==='string'||typeof v==='number').join(' · ')
      if(value==null || value==='' || typeof value==='object') return
      facts.append(el('dt',label),el('dd',String(value)))
    }
    fact('Classement',row.reason)
    fact('Conflit',row.conflicts?.length?'À résoudre':null)
    fact('Autres titres',row.aliases)
    fact('Édition',row.edition)
    fact('Interprète',row.artist)
    fact('Artiste de l’album',row.albumArtist)
    fact('Titre original',item?.originalTitle)
    fact('Pays',item?.country)
    fact('Langue',item?.language)
    fact('Studios',item?.studios)
    fact('Genres',item?.genres)
    fact('Statut',item?.status)
    fact('Diffusion',item?.dates)
    fact('Source',item?.provider||'Index local')
    if(item?.fieldCoverage){
      const fields={identity:'identité',summary:'résumé',genres:'genres',credits:'crédits',illustration:'affiche référencée',episodes:'liste des épisodes'}
      fact('Données confirmées',Object.keys(fields).filter(key=>item.fieldCoverage[key]===true).map(key=>fields[key]))
    }
    const stamp=item?.observedAt||item?.selectedAt
    if(stamp && Number.isFinite(new Date(stamp).getTime())) fact('Date de référence',new Date(stamp).toLocaleDateString('fr'))
    if(item?.rating!=null && item.ratingScale) fact('Note · '+item.provider,item.rating+' / '+item.ratingScale)
    panel.append(facts)
    return panel
  }
  function horizontalList(parent,label,cls){
    const head=el('div','','mc-strip-head'), rail=el('div','',cls+' mc-strip')
    rail.setAttribute('role','region')
    rail.setAttribute('aria-label',label)
    rail.tabIndex=0
    head.append(el('h3',label))
    for(const dir of [-1,1]){
      const arrow=button(dir<0?'‹':'›',()=>rail.scrollBy({left:dir*rail.clientWidth*.9}))
      arrow.setAttribute('aria-label',(dir<0?'Précédent · ':'Suivant · ')+label)
      head.append(arrow)
    }
    parent.append(head,rail)
    return rail
  }
  function describe(list,imageState,playFrom){
    const first=representative(list), item=first.editorial, group=el('div','','mc-feature')
    const poster=el('div'), details=el('div')
    group.append(poster,details)
    body.append(group)
    const name=lastCard?.perFile?source(first).name:(!first.manual&&item?.name)||title(first)
    poster.className='mc-cover mc-detail-cover'
    poster.setAttribute('aria-hidden','true')
    poster.dataset.mark=Array.from(name||'')[0]||''
    poster.style.setProperty('--hue',String(coverHue(name)))
    if(audio(first.type)) poster.classList.add('mc-square')
    art.show(poster,first,fileMode.checked||['image','unknown','bonus'].includes(first.type)?'source':'work',
      state=>{imageState.textContent='Illustration · '+state})
    const stats=groupStats(list)
    const {duration:seconds,durationsKnown:measured,episodes}=stats
    const info=information(first)
    const facts=[first.anime?'Animé':types[first.type],first.year||item?.year,first.edition,first.compilation?'Compilation':'',
      episodes?episodes+(episodes===1?' épisode':' épisodes'):'',
      stats.tracks?stats.tracks+(stats.tracks===1?' piste':' pistes'):'',
      measured?Math.round(seconds/60)+' min':'']
    details.append(el('h2',name),el('p',facts.filter(Boolean).join(' · ')))
    if(stats.sizesKnown) info.append(el('p',stats.bytes.toLocaleString('fr')+' octets · '+stats.sizesKnown+(stats.sizesKnown===1?' fichier':' fichiers')))
    const resume=list.find(row=>source(row)?.resume>0)
    if(resume){
      const file=source(resume)
      const num=resume.absolute??resume.episodes?.[0]
      details.append(button(num?'Reprendre · Ép. '+num:'Reprendre la lecture',()=>playFrom(resume),'primary'))
      if(file.media?.duration>0){
        const meter=el('progress')
        meter.max=file.media.duration
        meter.value=file.resume
        meter.setAttribute('aria-label','Progression de lecture')
        details.append(meter)
      }
    }
    if(item?.coverage==='partial') details.append(el('p','Couverture partielle du fournisseur.'))
    if(first.author) details.append(el('p','Auteur · '+first.author))
    if(first.narrator) details.append(el('p','Narration · '+first.narrator))
    if(first.composer) details.append(el('p','Composition · '+first.composer))
    if(first.composerEditorial){
      const composer=first.composerEditorial
      details.append(el('h4','Compositeur · '+(composer.name||first.composer||'')),
        el('p',composer.summary||''),credit(composer),
        button('Retirer les informations du compositeur',()=>forget(list,'composerEditorial')))
    }
    const links=el('div','','actions')
    if(first.artist && first.type==='music') links.append(button(first.artist,()=>showArtist(first.artist)))
    for(const name of new Set([...sagaNames(first),item?.saga])) if(name) links.append(button(name,()=>related(name)))
    details.append(links,info)
    if(!creditUrl(item)) return
    const values=[item.name,item.language,item.country,item.dates,...(item.genres||[])].filter(Boolean)
    details.append(el('p',values.join(' · ')),el('p',item.summary||''),credit(item))
    biography(details,item)
    if(item.cast?.length){
      const people=horizontalList(body,'Distribution','mc-cast')
      for(const person of item.cast.slice(0,40)){
        const card=el('div'), actor=button(person.name,()=>related(person.name))
        actor.dataset.initials=person.name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase()
        if(person.role) actor.append(el('small',person.role))
        card.append(actor)
        if(person.bio) card.append(el('p',person.bio))
        people.append(card)
      }
    }
    if(item.tracks?.length){
      const tracks=el('details')
      tracks.open=true
      tracks.append(el('summary','Liste éditoriale des pistes'))
      for(const name of item.tracks.slice(0,200)) tracks.append(el('p',name))
      details.append(tracks)
    }
    info.append(button('Retirer la fiche en ligne',()=>forget(list,'editorial')))
  }
  function representative(list){
    const rank=row=>isVerified(row)?row.editorial.poster?3:2:row.editorial?1:0
    return list.reduce((best,row)=>rank(row)>rank(best)||rank(row)===rank(best)&&row.id<best.id?row:best)
  }
  function unitGroups(list,mode,positions){
    const groups=new Map(), slots=new Map()
    const arcs=mode==='arcs', broadcast=mode==='broadcast'
    const ordered=list.slice().sort((a,b)=>{
      const x=positions.get(a), y=positions.get(b)
      if(broadcast && (x||y)){
        if(!x || !y) return x?-1:1
        if(x.season!==y.season || x.number!==y.number) return x.season-y.season||x.number-y.number
      }
      return (a.sourceChapters?.[0]??Infinity)-(b.sourceChapters?.[0]??Infinity)||
        (arcs?(a.arcIndex??Infinity)-(b.arcIndex??Infinity):0)||
        (a.absolute??Infinity)-(b.absolute??Infinity)||compareRows(a,b)
    })
    for(const row of ordered){
      const episode=positions.get(row)
      const label=broadcast?(episode?'Diffusion '+episode.season:'Épisodes à confirmer'):
        arcs && row.arc?[row.arcIndex!=null?'Arc '+String(row.arcIndex).padStart(2,'0'):'Arc',row.arc].join(' · '):row.season!=null?'Saison '+row.season:row.absolute!=null?'Numérotation absolue':row.disc!=null?(row.type==='audiobook'?'Partie ':'Disque ')+row.disc:row.edition||'Versions'
      if(!groups.has(label)) groups.set(label,[])
      const slot=row.type==='series' && row.absolute!=null && !review(row) && !row.separated?
        JSON.stringify([label,row.group,row.arc,row.absolute,episode?.id]):null
      if(slot && slots.has(slot)) slots.get(slot).push(row)
      else{
        const versions=[row]
        groups.get(label).push(versions)
        if(slot) slots.set(slot,versions)
      }
    }
    return groups
  }
  function playableRows(playbackSlots,choices,selected){
    const unique=new Map()
    for(const versions of playbackSlots){
      const row=versions.includes(selected)?selected:choices?.get(versions)||versions[0]
      const file=source(row)
      if(!file||row.removed||row.excluded||row.partial||!describeFormat(file).playable) continue
      unique.set(row.id,row)
    }
    return [...unique.values()]
  }
  function playableWorkRow(row){
    const file=source(row)
    return file&&!row.partial&&!row.removed&&!row.excluded&&describeFormat(file).playable
  }
  function playSaga(items,selectedWork,selectedRow){
    const slots=[]
    for(const list of items){
      const first=representative(list)
      if(first.type!=='series'){
        const chosen=list===selectedWork&&selectedRow&&playableWorkRow(selectedRow)?selectedRow:first
        const row=playableWorkRow(chosen)?chosen:list.find(playableWorkRow)
        if(row) slots.push([row])
        continue
      }
      const positions=new Map(list.map(row=>[row,verifiedBroadcast(row)]))
      const groups=unitGroups(list,list.some(row=>row.arc)?'arcs':'all',positions)
      for(const group of groups.values()) for(const versions of group) slots.push(versions)
    }
    const rows=playableRows(slots)
    const selected=selectedWork?rows.find(row=>selectedWork.includes(row)):rows[0]
    if(!selected) return stale()
    return actions.play(rows.map(source),source(selected))
  }
  const detailTrail=[]
  function showDetail(list,active,restored){
    // Remember only window boundaries and ordering, never retained DOM or media.
    let modeShown
    const filmWindows=new Map()
    const windows=new Map()
    function visitRelative(row,single){
      const id=displayKey(row)
      if(!source(row)||!active.get(id)?.includes(row)) return stale()
      if(detailTrail.length>=32) detailTrail.shift()
      detailTrail.push({detail,lastCard,modeShown,windows,filmWindows,y:window.scrollY,offsets:[...body.querySelectorAll('.mc-strip')].map(node=>node.scrollLeft)})
      detail=id
      lastCard=single?{source:row.id,perFile:true}:null
      render()
      body.querySelector('[data-media-back]')?.focus()
      window.scrollTo(0,0)
    }
    list.sort(compareRows)
    const first=representative(list)
    const back=button('← Retour',()=>{
      const previous=detailTrail.pop()
      if(previous){
        detail=previous.detail
        lastCard=previous.lastCard
        render(previous)
        body.querySelectorAll('.mc-strip').forEach((node,i)=>{node.scrollLeft=previous.offsets[i]||0})
        window.scrollTo(0,previous.y)
        return
      }
      if(!managing && browse.hasHistory) return browse.back()
      detail=null;render()

    })
    back.dataset.mediaBack='true'
    body.append(back)
    const imageState=el('p')
    // Use the entire displayed grouping, including cards behind “Voir la suite”.
    // Never reconstruct an episode order from the Drive or from mounted DOM nodes.
    let playbackSlots=[]
    const choices=new Map()
    function orderedRows(selected){
      if(first.type!=='series'&&!isolated) return list
      return playableRows(playbackSlots,choices,selected)
    }
    function playFrom(selected){
      if(selected&&selected.type!=='series'&&!isolated) return play([selected])
      const ordered=orderedRows(selected)
      const index=selected?ordered.indexOf(selected):0
      if(index<0||!ordered.length) return stale()
      const entries=ordered.map(source)
      return actions.play(entries,entries[index])
    }
    function applyOrder(action){
      const ordered=isolated?list:orderedRows()
      if(!ordered.length) return stale()
      return action(ordered)
    }
    describe(list,imageState,playFrom)
    const why=el('details','','mc-source-options')
    why.append(el('summary','Pourquoi ce classement ?'))
    const scope=scanRoots==null?null:new Set(scanRoots)
    const result=diagnosis(list,config,row=>scanRoots!==undefined&&included(row,scope)&&!privateFolder(row),automaticIdentity)
    const yes=value=>value?'oui':'non'
    why.append(el('p',['Identification locale · '+yes(result.identified),
      'Recherche automatique · '+yes(result.automatic),'Fiche obtenue · '+yes(result.record),
      'Épisodes reliés à une fiche distante · '+result.linked].join(' — ')),imageState)
    if(result.blockers.length) why.append(el('p',result.blockers.join(' · ')))
    const membershipsForWork=sagaNames(first).length?sagaGroups(active.values()).filter(g=>
      g.items.some(work=>work.some(row=>row.id===first.id))):[]
    const {siblings,sagas}=parentMedia(first,active,source,membershipsForWork)
    const isolated=list.length===1&&siblings.length>1
    const unitsList=isolated?siblings:list
    for(const group of membershipsForWork){
      const {id,label:name,local,ambiguous}=group
      const hint=first.sagaHint
      const order=first.sagaOrders?.[id]??first.collectionIndex
      const evidence=local?hint?.reason||name:name+' · métadonnées'
      why.append(el('p',['Saga',evidence,order?'Ordre manuel '+order:'',
        ambiguous?'Rangs contradictoires à vérifier':''].filter(Boolean).join(' · ')))
      if(session.access!=='owner') continue
      const position=el('input')
      position.type='number'
      position.min='1'
      position.max=String(Number.MAX_SAFE_INTEGER)
      position.value=order??''
      position.setAttribute('aria-label','Ordre dans la collection · '+name)
      const apply=value=>save(list.map(row=>{
        const sagaOrders={...row.sagaOrders}
        if(value==null) delete sagaOrders[id]
        else sagaOrders[id]=value
        return {...row,sagaOrders}
      }),list)
      why.append(position,button('Appliquer l’ordre',async()=>{
        if(position.reportValidity()) await apply(position.value?Number(position.value):null)
      }),button('Retirer de '+name,()=>apply(false)))
    }
    if(!membershipsForWork.length&&first.sagaHint)
      why.append(el('p',first.sagaHint.label+' · appartenance écartée ou indices de collection insuffisants'))
    if(first.workConflict) why.open=true
    for(const row of list){
      const conflicts=row.editorial?.positionConflicts
      if(!conflicts?.length) continue
      why.open=true
      why.append(el('p','Identifiants d’épisode contradictoires · '+row.name))
      if(session.access!=='owner'||byId.get(row.id)!==row) continue
      for(const ep of conflicts){
        const label=[ep.season+'×'+ep.number,ep.title,'TVmaze '+ep.id].join(' · ')
        why.append(button('Confirmer '+label,async()=>{
          if(!current([row])||ep.showId!==row.editorial.id) return stale()
          const editorial={...row.editorial,episodes:row.editorial.episodes.map(old=>
            old.season===ep.season&&old.number===ep.number?ep:old),
            positionConflicts:conflicts.filter(other=>other.season!==ep.season||other.number!==ep.number)}
          await save([{...row,editorial,editorialHistory:[...(row.editorialHistory||[]),row.editorial].slice(-5)}],[row])
        }))
      }
    }
    if(session.access==='owner'&&list.every(row=>byId.get(row.id)===row)){
      const refused=list.some(refusedWork)
      why.append(button(refused?'Autoriser à nouveau la recherche de cette œuvre':'Ne plus rechercher cette œuvre',async()=>{
        if(!current(list)) return stale()
        stopAutomatic()
        art.clear()
        const keys=new Set(list.map(policyKey))
        const members=[...byId.values()].filter(row=>keys.has(policyKey(row))&&source(row))
        await save(members.map(row=>({...row,searchRefused:!refused})),members)
      }))
    }
    const candidates=list.filter(row=>!refusedWork(row)&&row.folderOnly&&row.confirmedTitle!==publicIdentity(row)&&row.type==='series'&&!review(row)&&
      !row.workConflict&&!row.manual&&!row.personal&&!row.pinned&&!row.separated&&!row.veto&&!row.rejectedGroups?.length&&
      !row.editorial&&byId.get(row.id)===row&&queryTitle(row.title)&&included(row,scope)&&!privateFolder(row))
    if(session.access==='owner'&&online&&config.automatic&&config.providers.includes('tvmaze')&&
       scanRoots!==undefined&&candidates.length&&candidates.every(row=>row.title===first.title)){
      why.open=true
      why.append(button('Autoriser la recherche TVmaze du titre « '+queryTitle(first.title)+' »',async()=>{
        if(automaticController||!online||!config.automatic||!current(candidates)) return stale()
        stopAutomatic()
        await save(candidates.map(row=>({...row,confirmedTitle:publicIdentity(row)})),candidates)
      }))
    }
    body.append(why)
    if(!managing) body.append(browse.memberships(list))
    if(first.type==='image'){
      body.append(button('Ouvrir l’image',()=>play(list),'primary'),
        button('Afficher dans Fichiers',()=>{if(source(first)) actions.reveal(source(first))}))
      return
    }
    if(list.every(row=>byId.get(row.id)===row)){
      const links=organize.links(list,save,()=>{resetFilters();search.value='';tab='Bibliothèque'})
      if(!managing) links.querySelector('summary').textContent='Modifier les groupes'
      body.append(links)
      if(session.access==='owner'){
        const edit=el('details'), input=el('input')
        input.value=title(first)
        input.maxLength=180
        input.setAttribute('aria-label','Titre corrigé')
        edit.append(el('summary','Corriger l’identification'),input,button('Enregistrer le titre',()=>{
          const value=input.value.trim()
          if(!value || !input.reportValidity()) return
          return save(list.map(row=>({...row,manual:true,[audio(row.type)&&row.album?'album':'title']:value})),list)
        }))
        if(list.length<=200 && !list.some(row=>row.conflicts?.length)) body.append(edit)
      }
    }
    if(extras || sidecars.size || list.some(row=>row.sidecarOverflow)){
      const folders=new Set(list.flatMap(r=>r.seriesRoot?[r.parent,r.seriesRoot]:[r.parent]))
      const context=extras?rows:sidecars.values()
      function* local(){
        for(const row of context) if((folders.has(row.parent) || row.seriesRoot && folders.has(row.seriesRoot)) && source(row)) yield row
      }
      const result=relatedSources(local())
      ambiguous=result.ambiguous
      const bonus=result.bonuses.get(detail)
      if(bonus?.length){
        const panel=el('details')
        panel.append(el('summary','Bonus possibles · '+bonus.length))
        let offset=0
        const more=button('Voir plus de bonus',append)
        function append(){
          more.remove()
          for(const row of bonus.slice(offset,offset+20)) panel.append(version(row))
          offset+=20
          if(offset<bonus.length) panel.append(more)
        }
        panel.ontoggle=()=>{if(panel.open && !offset) append()}
        body.append(panel)
      }
    }
    const tools=el('div','','actions')
    if(audio(first.type)){
      tools.append(button('Lire dans l’ordre',()=>isolated?playFrom():play(list),'primary'),button('Mélanger',()=>{
        const shuffled=list.slice()
        for(let i=shuffled.length-1;i>0;i--){
          const j=Math.floor(Math.random()*(i+1))
          ;[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]]
        }
        play(shuffled)
      }))
    }
    if(first.type==='series') tools.append(button('Lire dans l’ordre',()=>playFrom(),'primary'))
    if(list.every(row=>byId.get(row.id)===row&&describeFormat(source(row)).playable)) tools.append(button('Ajouter à la file',()=>applyOrder(enqueuePlayback)))
    if(session.access==='owner') tools.append(button('Ajouter à une liste',()=>applyOrder(playlist)))
    body.append(tools)
    knownEpisodes=new Map()
    if(first.editorial?.provider==='TVmaze' && creditUrl(first.editorial)){
      const valid=()=>!closed && !home.hidden && tools.isConnected && source(first) && session.revision===revision
      const placeholders=knownEpisodes
      const pending=detailPending=readKnownEpisodes(session,first.editorial,valid).then(entries=>{
        if(!valid() || knownEpisodes!==placeholders) return
        for(const entry of entries||[]) placeholders.set(entry.season+'-'+entry.number,entry)
        for(const node of body.querySelectorAll('[data-episode]')) fillEpisode(node)
      }).catch(()=>{}).finally(()=>{if(detailPending===pending) detailPending=undefined})
    }
    const units=el('div','','mc-units')
    if(isolated){
      units.classList.add('mc-parent-units')
      body.append(version(first,playFrom))
    }
    body.append(units)
    for(const saga of sagas){
      const panel=el('section','',saga.folder?'mc-parent-folder':'mc-parent-saga')
      const label=(saga.folder?'Dans le dossier · ':'Dans la saga · ')+saga.label
      const rail=horizontalList(panel,label,'mc-episodes mc-film-rail')
      body.append(panel)
      const works=saga.items
      const selected=works.findIndex(work=>work.some(row=>row.id===first.id))
      const prior=restored?.filmWindows?.get(saga.id)
      const reuse=prior&&prior.start<=selected&&selected<prior.end
      let start=reuse?prior.start:selected>=30?selected-2:0
      let end=start
      const earlier=button('Voir les précédents',()=>{
        const anchor=earlier.nextElementSibling
        const x=anchor.getBoundingClientRect().left
        const previous=start
        start=Math.max(0,start-30)
        insert(start,previous,anchor)
        earlier.hidden=!start
        rail.scrollLeft+=anchor.getBoundingClientRect().left-x
      })
      const more=button('Voir la suite',append)
      if(start) rail.append(earlier)
      rail.append(more)
      function append(){
        const from=end
        end=Math.min(works.length,end+30)
        insert(from,end,more)
        more.hidden=end===works.length
      }
      function insert(from,to,before){
        for(let i=from;i<to;i++){
          const work=works[i]
          const row=i===selected?first:representative(work)
          if(!source(row)) continue
          const card=el('article','','mc-version mc-film-card')
          const cover=el('b','','mc-film-cover')
          const name=(!row.manual&&row.editorial?.name)||title(row)
          cover.style.setProperty('--hue',String(coverHue(name)))
          cover.dataset.mark=Array.from(name)[0]||''
          cover.setAttribute('aria-hidden','true')
          card.append(cover,el('strong',name))
          const year=row.year||row.editorial?.year
          if(year) card.append(el('small',String(year)))
          const controls=el('div','','actions')
          if(i===selected){
            card.setAttribute('aria-current','true')
            card.append(el('small','Fiche ouverte'))
          }else controls.append(button('Voir la fiche',()=>visitRelative(row,false)))
          if(work.some(playableWorkRow)){
            controls.append(button('Lire',()=>playSaga(works,work,row),'primary'))
          }
          card.append(controls)
          rail.insertBefore(card,before)
          art.show(cover,row,'work')
        }
        filmWindows.set(saga.id,{start,end})
      }
      append()
      while(reuse&&end<Math.min(prior.end,works.length)) append()
      const current=rail.querySelector('[aria-current=true]')
      if(current&&!reuse) rail.scrollLeft+=current.getBoundingClientRect().left-rail.getBoundingClientRect().left
    }
    const positions=new Map()
    for(const row of unitsList){
      const episode=verifiedBroadcast(row)
      if(episode) positions.set(row,episode)
    }
    const hasArcs=unitsList.some(row=>row.arc)
    const modes=el('div','','mc-modes')
    function addMode(id,label){
      const option=button(label,()=>drawUnits(id))
      option.dataset.mode=id
      modes.append(option)
    }
    if(hasArcs) addMode('arcs','Par arcs')
    if(hasArcs || positions.size) addMode('all','Tous les épisodes')
    if(positions.size) addMode('broadcast','Ordre de diffusion')
    if(modes.childElementCount) units.before(modes)
    const previousMode=restored?.modeShown
    drawUnits([...modes.children].some(b=>b.dataset.mode===previousMode)?previousMode:hasArcs?'arcs':'all',restored?.windows)
    function drawUnits(mode,prior){
      modeShown=mode
      windows.clear()
      for(const option of modes.children) option.setAttribute('aria-pressed',String(option.dataset.mode===mode))
      units.replaceChildren()
      if(isolated) units.append(el('h2',(first.type==='series'?'Toute la série · ':'Tout l’album · ')+title(first)))
      function unit(row){
        const panel=version(row,playFrom)
        if(isolated&&row===first){
          panel.setAttribute('aria-current','true')
          panel.prepend(el('strong',first.type==='series'?'Épisode sélectionné':'Piste sélectionnée'))
        }else if(unitsList.length>1&&(row.type==='series'||audio(row.type))){
          panel.append(button('Voir la fiche',()=>visitRelative(row,true)))
        }
        return panel
      }
      const groups=unitGroups(unitsList,mode,positions)
      playbackSlots=[...groups.values()].flat()
      choices.clear()
      const jumps=el('nav','','mc-strip mc-jumps')
      jumps.setAttribute('aria-label','Accès aux groupes de la fiche')
      if(groups.size>1) units.append(jumps)
      for(const [name,items] of groups){
        const panel=el('section','','mc-unit-group')
        const count=items.reduce((sum,rows)=>sum+rows.length,0)
        const label=name+' · '+count+(count===1?' source':' sources')
        const section=items.length>1?horizontalList(panel,label,'mc-episodes'):el('div')
        if(items.length===1) panel.append(el('h3',label),section)
        if(groups.size>1){
          const jump=button(name,()=>{
            for(const other of jumps.children) other.setAttribute('aria-current',String(other===jump))
            panel.tabIndex=-1
            panel.focus({preventScroll:true})
            panel.scrollIntoView({block:'start'})
          })
          jumps.append(jump)
        }
        const selected=isolated?items.findIndex(slot=>slot.includes(first)):-1
        const saved=prior?.get(name)
        const reuse=saved&&saved.start<items.length&&(selected<0||selected>=saved.start&&selected<saved.end)
        let start=reuse?saved.start:selected>29?selected-2:0,offset=start
        const more=button('Voir la suite',append)
        const earlier=button('Voir les précédents',()=>{
          const anchor=earlier.nextElementSibling
          const x=anchor.getBoundingClientRect().left
          const end=start
          start=Math.max(0,start-30)
          insert(start,end,anchor)
          windows.set(name,{start,end:offset})
          earlier.hidden=!start
          section.scrollLeft+=anchor.getBoundingClientRect().left-x
        })
        if(start) section.append(earlier)
        section.append(more)
        function insert(from,to,before){
          for(const rows of items.slice(from,to)){
            const first=rows[0]
            if(rows.length===1){section.insertBefore(unit(first),before);continue}
            const box=el('div'), select=el('select'), current=el('div')
            select.setAttribute('aria-label','Version de l’épisode '+first.absolute)
            for(const [i,row] of rows.entries()){
              const file=source(row)
              const text=['Version '+(i+1),row.edition,technicalLabels(row,file).quality,file?.name?.split('.').pop()?.toUpperCase()].filter(Boolean)
              select.add(new Option(text.join(' · '),row.id))
            }
            if(isolated&&rows.some(row=>row.id===list[0].id)) select.value=list[0].id
            select.onchange=()=>{
              const row=rows[select.selectedIndex]
              if(row && source(row)){
                choices.set(rows,row)
                current.replaceChildren(unit(row))
              }
            }
            select.onchange()
            box.append(select,current)
            section.insertBefore(box,before)
          }
        }
        function append(){
          insert(offset,offset+30,more)
          offset+=30
          windows.set(name,{start,end:offset})
          more.hidden=offset>=items.length
        }
        units.append(panel)
        append()
        while(reuse&&offset<saved.end&&offset<items.length) append()
        if(selected>=0){
          const node=section.querySelector('[aria-current=true]')
          if(node) section.scrollLeft+=node.getBoundingClientRect().left-section.getBoundingClientRect().left
        }
      }
    }
  }
  function sagaSnapshot(){
    return new Map(sagaGroups(groups.values()).map(g=>[g.id,{
      keys:g.items.map(list=>displayKey(list[0])),ambiguous:g.ambiguous||g.disambiguate,
      duplicates:g.items.reduce((n,list)=>n+Math.max(0,list.length-1),0)
    }]))
  }
  function sagaDelta(before,after){
    let created=0,expanded=0,ordered=0,ambiguous=0,duplicates=0
    for(const [id,g] of after){
      const old=before.get(id)
      if(!old) created++
      else if(g.keys.length>old.keys.length) expanded++
      else if(g.keys.length===old.keys.length&&g.keys.some((k,i)=>old.keys[i]!==k)) ordered++
      if(g.ambiguous) ambiguous++
      duplicates+=Math.max(0,g.duplicates-(old?.duplicates||0))
    }
    return created||expanded||ordered||ambiguous||duplicates?[created+(created===1?' saga créée':' sagas créées'),expanded+(expanded===1?' enrichie':' enrichies'),
      ordered+(ordered===1?' réordonnée':' réordonnées'),ambiguous+(ambiguous===1?' ambiguë':' ambiguës'),
      duplicates+(duplicates===1?' variante regroupée':' variantes regroupées')].join(' · '):''
  }
  function play(list){
    const entries=list.map(source)
    if(entries.every(Boolean)) return actions.play(entries)
  }
  function fillEpisode(node){
    const entry=knownEpisodes.get(node.dataset.episode)
    if(entry) node.textContent=[entry.name,entry.airdate,'TVmaze · CC BY-SA'].filter(Boolean).join(' · ')
  }
  function verifiedBroadcast(row){
    const proof=row.providerPosition, item=row.editorial
    if(row.type!=='series' || item?.provider!=='TVmaze' || proof?.mapping!=='verified' ||
      proof.provider!==item.provider || proof.showId!==item.id || !Number.isSafeInteger(row.absolute) ||
      proof.absolute!==row.absolute || !Number.isSafeInteger(proof.episodeId)) return
    const entries=item.episodes?.filter(e=>e.id===proof.episodeId && (e.showId==null || e.showId===item.id) &&
      Number.isInteger(e.season) && Number.isInteger(e.number))
    if(entries?.length===1) return entries[0]
  }
  function version(row,playFrom=item=>play([item])){
    const file=source(row), panel=el('article','','mc-version')
    if(!file) return panel
    const number=row.episodes?.length?'Ép. '+row.episodes.join(', '):row.absolute!=null?'Ép. '+row.absolute:row.track?'Piste '+row.track:''
    const heading=el('strong')
    if(number) heading.append(el('span',number+' · ','mc-number'))
    heading.append([row.artist,row.episodeTitle||row.title].filter(Boolean).join(' · '))
    panel.append(heading)
    if(file.media?.duration) panel.append(el('small',Math.round(file.media.duration/60)+' min'))
    const {quality,languages}=technicalLabels(row,file)
    const details=[managing&&row.arc,managing&&row.absolute!=null&&!row.sourceChapters?'Numéro absolu '+row.absolute:'',row.part?'Partie '+row.part:'',row.edition,quality,row.technical?.width&&row.technical?.height?row.technical.width+' × '+row.technical.height:'',...languages].filter(Boolean)
    if(details.length) panel.append(el('p',details.join(' · ')))
    if(row.type==='series') for(const number of row.episodes||[]){
      if(row.editorial?.episodes?.some(e=>e.season===row.season && e.number===number)) continue
      const text=el('small')
      text.dataset.episode=row.season+'-'+number
      fillEpisode(text)
      panel.append(text)
    }
    const mapped=verifiedBroadcast(row)
    if(row.absolute!=null && row.editorial?.provider==='TVmaze' && !mapped) panel.append(el('small','Épisode à confirmer'))
    for(const episode of row.editorial?.episodes||[]){
      if(row.absolute!=null && !row.episodes?.length && mapped!==episode) continue
      const position=mapped===episode?'TVmaze '+episode.season+'×'+episode.number:''
      const caption=el('p',[position,episode.title,episode.date].filter(Boolean).join(' · '))
      panel.append(caption)
      if(!fileMode.checked&&!review(row)&&episode.image&&(mapped===episode||
        row.absolute==null&&row.season===episode.season&&row.episodes?.includes(episode.number)))
        art.show(caption,row,'episode',undefined,episode)
    }
    const track=row.editorial?.sourceTrack
    if(track&&row.type==='music'&&track.parent===row.editorial.id&&track.edition===(row.edition||'')&&
      track.disc===(row.disc||1)&&track.number===row.track) panel.append(el('p',track.title+' · Wikidata'))
    if(row.date) panel.append(el('small',row.date))
    const evidence=[row.reason,...(row.warnings||[]),row.suggestion,...(row.evidence||[])].filter(x=>typeof x==='string')
    if(row.suggestion?.title) evidence.push('Rattachement proposé · '+row.suggestion.title)
    if(Number.isFinite(row.score)) evidence.push('Score local '+row.score)
    if(evidence.length) panel.append(el('small',[...new Set(evidence)].join(' · ')))
    const controls=el('div','','actions')
    const playable=describeFormat(file).playable||['book','manga'].includes(row.type)
    if(byId.get(row.id)!==row){
      if(playable) controls.append(button('Lire',()=>playFrom(row),'primary'))
      controls.append(
        button('Afficher dans Fichiers',()=>{if(source(row)) actions.reveal(file)}))
      panel.append(controls)
      return panel
    }
    const options=el('details','','mc-source-options')
    options.append(el('summary','Plus d’options'))
    if(playable) controls.append(button('Lire',()=>playFrom(row),'primary'),button('Dans la file',()=>enqueuePlayback([row])))
    const secondary=managing?controls:options
    secondary.append(button('Afficher dans Fichiers',()=>{if(source(row)) actions.reveal(file)}),
      button('Retirer de Médias',()=>{
        if(window.confirm('Retirer cette version de Médias ? Le fichier original reste dans le Drive.')) return save([{...row,removed:true}],[row])
      }))
    const folder=file.parent||''
    const privacy=el('details')
    privacy.append(el('summary','Confidentialité du dossier'))
    privacy.append(button(excluded.has(folder)?'Autoriser les demandes pour ce dossier':'Exclure ce dossier des recherches en ligne',async()=>{
      if(!source(row)) return
      clearOnline()
      const next=new Set(excluded)
      if(next.has(folder)) next.delete(folder)
      else next.add(folder)
      await stopSearches()
      await job.save([],{excludedFolders:[...next]})
    }))
    if(managing) panel.append(privacy)
    else options.append(privacy)
    if(file.resume>0) panel.append(el('p','Reprise à '+Math.floor(file.resume/60)+' min '+Math.floor(file.resume%60)+' s'))
    if(row.type==='series' && (row.absolute!=null || row.season>0 && row.episodes?.length) && !review(row)){
      controls.append(button(row.watched?'Marquer à revoir':'Marquer comme vu',()=>save([{...row,watched:!row.watched}],[row])))
    }
    if(row.artist && row.type==='music') controls.append(button(row.artist,()=>showArtist(row.artist)))
    panel.append(controls)
    if(!managing) panel.append(options)
    return panel
  }
  async function persistPolicy(next,choice=commonsChoice){
    stopAutomatic()
    clearOnline()
    art.clear()
    // Revoke immediately, even when the subsequent encrypted commit fails.
    online=false
    configureOnline(session,settings())
    applied=undefined
    try{
      await stopSearches()
      evaluations.clear()
      await job.save([],{evaluations:[],consentChosen:true,commonsChoice:choice,onlineConfig:settings(next,availableServices),
        metadataTaskId:taskId||crypto.randomUUID()})
    }catch(error){
      config=settings()
      render()
      throw error
    }
    // Consent may arrive after a short local inventory has already finished.
    if(next.automatic && !activeRun && scanRoots!==undefined && progress.status==='done')
      await start(scanRoots,undefined,'choice')
  }
  function consentControls(container){
    if(session.access!=='owner') return
    if(scanRoots===undefined) container.append(el('p','Lancez une analyse depuis Fichiers pour choisir les médias à identifier.'))
    if(online && config.automatic){
      container.append(el('p','Les fiches sont recherchées automatiquement sur cet appareil. Les dossiers exclus restent privés.'),
        button('Désactiver les associations automatiques',()=>persistPolicy({...config,enabled:false,automatic:false})))
    }else{
      container.append(el('p','Autoriser TVmaze et Wikidata à recevoir les titres reconnus de cette sélection et des prochaines analyses sur cet appareil ? Les images peuvent provenir de TVmaze et de Wikimedia Commons. Ces services voient votre adresse IP. Aucun fichier ni chemin de dossier n’est envoyé.'),
        button('Autoriser les fiches automatiques',()=>persistPolicy({...config,enabled:true,automatic:true,providers:commonsChoice===false?['tvmaze','wikidata']:['tvmaze','wikidata','commons']}),'primary'),
        button('Rester hors ligne',()=>persistPolicy({...config,enabled:false,automatic:false})))
    }
  }
  function budgetText({used,limit,retryAt},showTime=true){
    if(limit==='auto') return 'Mode automatique · '+used+' requêtes sur 24 h · aucun plafond quotidien local'
    return 'Budget local sur 24 h · '+used+' / '+limit+' requêtes'+
      (!limit?' · recherches suspendues':showTime&&retryAt?' · prochaine disponibilité le '+new Date(retryAt).toLocaleString('fr-FR'):'')
  }
  function budgetControls(consent){
    const label=el('label','Budget local sur 24 h '), input=el('input'), usage=el('p')
    input.type='number'
    input.placeholder='Automatique'
    input.min='0'
    input.max=String(dailyMax)
    input.step='1'
    input.value=config.limits.daily==='auto'?'':String(config.limits.daily)
    input.setAttribute('aria-label','Budget local sur 24 h')
    usage.setAttribute('role','status')
    label.append(input)
    const apply=button('Appliquer le budget',async()=>{
      if(!owner()||!input.isConnected||!input.reportValidity()) return
      if(activeRun||automaticController){
        usage.textContent='Attendez la fin de l’analyse en cours.'
        return
      }
      const daily=input.value===''?'auto':input.valueAsNumber
      if(daily===config.limits.daily&&(daily==='auto'||config.limits.dailyCustom)) return
      apply.disabled=true
      const pending=deferredRun
      const onlineConfig=settings({...config,limits:{...config.limits,daily,dailyCustom:daily!=='auto'}},availableServices)
      try{
        // Preserve permissions, task credits, evaluations and the shared ledger.
        await job.save([],{onlineConfig})
        if(!owner()||activeRun||pending!==deferredRun||!online||!config.automatic) return
        if(pending?.dailyBudget&&pending.stage==='waiting'){
          const state=await dailyUsage(daily)
          if(!owner()||activeRun||pending!==deferredRun) return
          if(daily&&!state.retryAt) await start(pending.roots,pending)
          else{
            const waiting={...pending,retryAt:state.retryAt||0}
            retry(waiting)
            finalNote=waitingNote(waiting)+' · '+budgetText(state,false)
            await job.checkpoint({analysisRun:waiting})
            render()
          }
        }
      }finally{apply.disabled=false}
    })
    consent.append(label,apply,usage,el('small','Laissez le champ vide pour le mode automatique sans plafond quotidien local. Un nombre de 0 (pause) à '+dailyMax+' limite les requêtes de métadonnées sur 24 h glissantes, tous comptes confondus sur ce client. Les délais des services restent applicables.'))
    consent.addEventListener('toggle',async()=>{
      if(!consent.open||!owner()) return
      try{
        const state=await dailyUsage(config.limits.daily)
        if(usage.isConnected&&owner()) usage.textContent=budgetText(state)
      }catch{usage.textContent='Compteur local indisponible.'}
    })
  }
  function privacyPanel(){
    if(session.access!=='owner') return
    const consent=el('details','','mc-config')
    consent.append(el('summary',online && config.automatic?'Fiches et illustrations en ligne':'Identifier mes médias'))
    consentControls(consent)
    if(session.access==='owner'){
      const label=el('label'), toggle=el('input')
      toggle.type='checkbox'
      toggle.checked=remoteCatalog
      toggle.disabled=!!activeRun&&!finalNote
      toggle.onchange=async()=>{
        try{
          const enabled=toggle.checked
          await job.save([],{remoteCatalog:enabled,policyPending:true})
          await receive('local',true)
        }catch{actions.report()}
      }
      label.append(toggle,' Synchroniser le catalogue chiffré entre mes appareils')
      if(preference===undefined) consent.append(el('p','Activez le partage pour publier les fiches locales sur ce coffre. Les autorisations de recherche restent propres à cet appareil.'))
      consent.append(label)
      if(online&&config.automatic&&config.providers.includes('wikidata')){
        const pics=el('label'), box=el('input')
        box.type='checkbox'
        box.checked=config.providers.includes('commons')
        box.onchange=()=>persistPolicy({...config,providers:box.checked?
          [...config.providers,'commons']:config.providers.filter(id=>id!=='commons')},box.checked).catch(actions.report)
        pics.append(box,' Autoriser les images de Wikimedia Commons pour les œuvres Wikidata')
        consent.append(pics)
      }
    }
    budgetControls(consent)
    nav.append(consent)
  }
  function render(restored){
    detailPending=undefined
    if(!detail) detailTrail.length=0
    art.clear()
    if(closed || home.hidden) return
    if(!available || session.revision!==revision) rebuild()
    scheduleAutomatic()
    const railOffsets=new Map()
    for(const rail of body.querySelectorAll('.mc-rail')) railOffsets.set(rail.dataset.group,rail.scrollLeft)
    updates.hidden=true
    pendingRender=false
    queryToken++
    nav.replaceChildren()

    const browsing=!managing && tab==='Accueil'
    browse.mode(browsing,detail)
    for(const node of [categories,toolbar,management,nav,autoStatus]) node.hidden=browsing
    const tabScroll=categories.scrollLeft
    categories.replaceChildren()
    organize.panel.hidden=!!detail || tab==='Artistes'
    for(const name of ['Accueil',...(shelf('Vérifiés').size?['Vérifiés']:[]),'Films','Séries','Musique','Artistes','Bibliothèque','À identifier']){
      const item=button(name,()=>change(name))
      item.setAttribute('aria-pressed',String(tab===name))
      categories.append(item)
    }
    if(!browsing && !detail){
      const back=button('Retour aux médias',()=>{if(browse.hasHistory) browse.back();else{managing=false;change('Accueil')}})
      back.dataset.mediaBack='true'
      categories.prepend(back)
    }
    categories.scrollLeft=tabScroll
    if(undo.length){
      nav.append(button('Annuler la modification',revert))
      const history=el('details')
      history.append(el('summary','Historique local · '+undo.length))
      for(const op of undo.slice().reverse()) if(op.before.every(allowed)){
        const before=op.before[0], after=op.after[0]
        history.append(el('p',op.before.length+' fichier(s) · '+title(before)+' → '+(after.removed?'Retrait':title(after))))
      }
      nav.append(history)
    }
    if(queue.length) queuePanel()
    const hidden=removed.filter(source)
    if(hidden.length){
      const panel=el('details')
      panel.append(el('summary','Retraits de Médias · '+hidden.length))
      let offset=0
      const more=button('Voir plus de retraits',append)
      function append(){
        more.remove()
        for(const row of hidden.slice(offset,offset+30)) panel.append(button('Rétablir · '+source(row).name,()=>{
          if(source(row)) return save([{...row,removed:false}],[row])
        }))
        offset+=30
        if(offset<hidden.length) panel.append(more)
      }
      panel.ontoggle=()=>{if(panel.open && !offset) append()}
      nav.append(panel)
    }
    shortcuts.replaceChildren()
    if(browsing) shortcuts.append(...nav.children)
    privacyPanel()
    clearOnline()
    body.replaceChildren()
    if(loading){
      const notice=el('small','Chargement progressif de la médiathèque…')
      notice.setAttribute('role','status')
      ;(browsing?shortcuts:nav).append(notice)
      // A time-sliced rebuild can expose only 128 entries on its first turn.
      // Rendering that prefix bypasses rail virtualization and discards every
      // card on the next turn. Let rebuild() schedule the complete projection.
      if(browsing&&!detail) return
    }
    const term=strip(search.value.trim())
    let active=groups
    if(center && browsing){
      home.dataset.center=center
      if(selection?.version!==projectionVersion){
        const job=selection={version:projectionVersion}
        const valid=()=>!closed && !session.locked && selection===job && projectionVersion===job.version
        centerGroups(center,actions.index(),byId,removed,allowed,valid).then(result=>{
          if(!valid()||!result) return
          job.groups=result
          render()
        }).catch(()=>{if(valid()){job.error=true;actions.report()}})
      }
      if(!selection.groups){
        body.append(el('p','Préparation de la sélection…'))
        return
      }
      active=selection.groups
      if(!detail){
        const header=el('div','','mc-center-head')
        const noun=center==='Images'?' image':' titre'
        header.append(el('h2',center),el('small',active.size+noun+(active.size>1?'s':'')))
        body.append(header)
      }
    }else delete home.dataset.center
    if(detail && active.has(detail)){
      // A file card owns its detail, including its preview and edit actions.
      const primary=active.get(detail).filter(row=>source(row)&&(!lastCard?.perFile||lastCard.source===row.id))
      if(!primary.length){detail=null;return render()}
      showDetail(primary,active,restored?.detail===detail?restored:null)
      // Secondary editions remain distinct from the main group for bulk changes.
      const linkedIds=new Set()
      if(secondary.size) for(const group of new Set(primary.map(key))){
        for(const row of secondary.get(group)?.values()||[]) if(row.type===primary[0].type &&
          displayKey(row)!==detail && source(row) && memberships(row).some(rel=>rel.group===group)) linkedIds.add(row)
      }
      const linked=[...linkedIds]
      if(linked.length){
        const panel=el('details')
        panel.append(el('summary','Autres éditions liées · '+linked.length))
        let offset=0
        const more=button('Voir plus de versions',append)
        function append(){
          more.remove()
          for(const row of linked.slice(offset,offset+30)){
            const link=memberships(row).find(rel=>primary.some(item=>key(item)===rel.group))
            panel.append(el('strong',link.edition||title(row)),version(row))
          }
          offset+=30
          if(offset<linked.length) panel.append(more)
        }
        panel.ontoggle=()=>{if(panel.open && !offset) append()}
        body.append(panel)
      }
      return
    }
    detail=null
    detailTrail.length=0
    if(!active.size){
      if(center && browsing){
        body.append(el('p','Aucun contenu dans cette catégorie.'),button('Ouvrir Fichiers',actions.files))
        return
      }
      if(progress.status==='running' || loading) body.append(el('p','Recherche des premiers médias…'))
      else{
        const welcome=el('section','','mc-welcome')
        welcome.append(el('h2','Retrouvez vos films, séries et albums'),
          el('p','Dans Fichiers, choisissez « Analyser ce dossier » pour classer vos titres et récupérer les métadonnées. Vos originaux restent à leur place.'))
        if(progress.status!=='paused') welcome.append(button('Classer tous les fichiers',()=>start(null),'primary'))
        welcome.append(button('Choisir un dossier',actions.files))
        body.append(welcome)
      }
      return
    }
    if(browsing){
      browse.draw(active.values(),railOffsets,center?[...active.values()].filter(list=>list.some(review)).length:shelf('À identifier').size,projectionVersion)
      return
    }
    const terms=Object.entries(facets).map(([id,input])=>[id,input.value.split(',').map(term=>term.trim()).filter(Boolean)]).filter(([,terms])=>terms.length)
    function accepts(row){
      const file=source(row)
      if(!file || !matchesFacets(row,file,terms,actions.index()?.get(file.parent)?.name)) return false
      switch(filter.value){
        case 'En cours':return file.resume>0
        case 'Favoris':return file.favorite
        case 'Classement manuel':return row.manual
        case 'À vérifier':return review(row)
        case 'HD mesurée':return file.media?.height>=720
        case '4K mesurée':return file.media?.width>=3840
        default:return true
      }
    }
    const filtered=fileMode.checked || !!term || terms.length>0 || filter.selectedIndex!==0
    const fastHome=tab==='Accueil' && !filtered
    const fastCategory=!organize.panel.open && !Object.keys(organize.state).length && !filtered && Object.values(types).includes(tab)
    const lists=[]
    if(!fastHome && !fastCategory){
      const fingerprint=JSON.stringify([catalogVersion,term,terms,filter.value,fileMode.checked])
      if(queryCache?.fingerprint===fingerprint) return draw(queryCache.lists)
      const iterator=groups.values(), token=queryToken
      queryPending=token
      const searching=el('p','Recherche dans la médiathèque…')
      searching.setAttribute('role','status')
      body.append(searching)
      function step(){
        if(closed || token!==queryToken || session.revision!==revision || home.hidden) return
        const start=performance.now()
        let count=0
        while(true){
          const {value:list,done}=iterator.next()
          if(done){
            queryCache={fingerprint,lists}
            queryPending=undefined
            searching.remove()
            draw(lists)
            return
          }
          if(!filtered) lists.push(list)
          else{
            const hits=list.filter(r=>source(r) && accepts(r) && (!term ||
            matchesText(strip([r.title,r.artist,r.album,r.year,r.name,r.arc,r.part,r.absolute,r.date,r.aliases?.join(' '),...sagaNames(r),r.author,r.edition,r.narrator,r.composer,r.editorial?.saga,r.editorial?.genres?.join(' '),r.editorial?.language,r.editorial?.cast?.map(p=>p.name).join(' '),r.editorial?.name,r.indications?.map(i=>i.value).join(' ')].join(' ')),term)))
            if(fileMode.checked) for(const row of hits) lists.push([row])
            else if(hits.length) lists.push(hits)
          }
          if(++count%64===0 && performance.now()-start>6){
            setTimeout(step,0)
            return
          }
        }
      }
      step()
    }else draw(lists)
    function draw(lists){
    if(tab==='Artistes'){
      const artists=new Map()
      for(const list of lists) for(const row of list){
        if(!row.artist || row.type!=='music' || !matchesText(strip(row.artist),term)) continue
        if(!artists.has(row.artist)) artists.set(row.artist,new Set())
        artists.get(row.artist).add(key(row))
      }
      const names=[...artists.keys()].sort((a,b)=>a.localeCompare(b,'fr'))
      const grid=el('div','','mc-grid')
      for(const name of names.slice(page*24,page*24+24)){
        const item=button(name,()=>showArtist(name))
        item.append(el('small',' · '+artists.get(name).size+' fiche(s)'))
        grid.append(item)
      }
      body.append(el('h3','Artistes · '+names.length),grid)
      if(page) body.append(button('Précédent',()=>{page--;render()}))
      if(names.length>(page+1)*24) body.append(button('Suivant',()=>{page++;render()}))
      return
    }
    const matches=(list,label)=>label==='Bibliothèque' || (label==='Vérifiés'?list.some(isVerified):label==='À identifier'?list.some(review):types[list[0].type]===label)
    const candidates=[]
    function cards(label,items,rail,total=items.length,windowed=false,visit,id='tab:'+label){
      if(!rail) return drawCards(label,items,rail,total,windowed,visit,id)
      const priority=visit?3:label==='Reprendre'?0:label==='Favoris'?1:label==='Vérifiés'?2:4
      candidates.push({label,items,total,visit,id,priority})
    }
    function drawCards(label,items,rail,total,windowed,visit,id){
      if(!items.length) return
      const heading=el('div','','actions'), line=el('div','',rail?'mc-rail':'mc-grid')
      heading.append(el('h3',label+' · '+total))
      if(visit && !organize.panel.open){
        const more=button('Tout voir',visit)
        more.setAttribute('aria-label','Tout voir · '+label)
        heading.append(more)
      }
      if(rail && items.length>1){
        for(const direction of [-1,1]){
          const arrow=button(direction<0?'←':'→',()=>line.scrollBy(direction*line.clientWidth,0))
          arrow.setAttribute('aria-label',label+(direction<0?' · précédent':' · suivant'))
          heading.append(arrow)
        }
      }
      if(rail && total>items.length && !visit) heading.append(button('Tout voir',()=>change(label)))
      const start=rail?0:page*24
      line.dataset.group=opaque(id)
      line.setAttribute('aria-label',label)
      line.setAttribute('role','group')
      for(const list of windowed?items:items.slice(start,start+(rail?12:24))){
        const row=['Reprendre','À suivre'].includes(label)?list[0]:representative(list)
        const card=button('',()=>{
          lastCard={id:displayKey(row),label:id,source:row.id,perFile:fileMode.checked,scroll:line.scrollLeft,y:window.scrollY}
          detail=displayKey(row);render()
          body.querySelector('button')?.focus()
        },'mc-card')
        cardIdentity.set(card,{id:displayKey(row),label:id,source:row.id})
        card.dataset.target=opaque(fileMode.checked?row.id:displayKey(row))
        card.dataset.type=row.type
        if(isVerified(row)) card.dataset.verified='true'
        if(label==='Reprendre'){
          card.onclick=()=>play([row])
          const file=source(row)
          if(file.media?.duration){
            const meter=el('progress')
            meter.max=file.media.duration
            meter.value=file.resume
            meter.setAttribute('aria-label','Position de lecture')
            card.append(meter)
          }
        }
        const episode=['Reprendre','À suivre'].includes(label)?row.episodes?.length?'S'+row.season+' · Ép. '+row.episodes.join(', '):row.absolute!=null?'Ép. '+row.absolute:'':''
        if(label==='À suivre') card.onclick=()=>play([row])
        card.append(el('b',fileMode.checked?row.name:row.editorial?.name||title(row)),el('small',[row.analysisState,episode,row.year,row.artist,list.length>1?list.length+' fichiers':types[row.type]].filter(Boolean).join(' · ')))
        line.append(card)
        art.show(card.querySelector('b'),row,fileMode.checked||['Reprendre','À suivre'].includes(label)||['image','unknown','bonus'].includes(row.type)?'source':'work')
      }
      body.append(heading,line)
      if(rail && railOffsets.has(line.dataset.group)) line.scrollLeft=railOffsets.get(line.dataset.group)
      if(!rail && page) body.append(button('Précédent',()=>{page--;render()}))
      if(!rail && start+24<total) body.append(button('Suivant',()=>{page++;render()}))
    }
    const resume=()=>lists.flatMap(list=>list.filter(r=>source(r).resume>0).map(r=>[r]))
    function following(candidatesList=lists){
      const result=[]
      for(const list of candidatesList){
        if(!list[0]) continue
        if(list[0].type!=='series') continue
        const seen=list.filter(r=>r.watched && !review(r) && r.season>0 && r.episodes?.length).sort(compareRows).at(-1)
        if(!seen){
          if(list.some(r=>r.sourceChapters)){
            const ordered=list.filter(r=>r.sourceChapters&&!review(r)).sort(compareRows)
            const last=ordered.filter(r=>r.watched).at(-1)
            const next=last&&ordered.find(r=>r.sourceChapters[0]>last.sourceChapters[1])
            if(next&&!source(next).resume) result.push([next])
            continue
          }
          const last=list.reduce((n,r)=>r.watched&&!review(r)?Math.max(n,r.absolute||0):n,0)
          if(last){
            const next=list.filter(r=>r.absolute===last+1 && !review(r) && !r.watched && !source(r).resume)
            if(next.length===1) result.push(next)
          }
          continue
        }
        const next=seen.episodes.at(-1)+1
        const candidates=list.filter(r=>r.season===seen.season && r.episodes?.includes(next))
        if(candidates.length!==1) continue
        const row=candidates[0]
        if(row.episodes[0]===next && !review(row) && !row.watched && !source(row).resume) result.push([row])
      }
      return result
    }
    const recent=()=>lists.map(list=>{
      let at=0
      for(const row of list){
        const date=source(row).importedAt
        const ms=typeof date==='number'?date:Date.parse(date)
        if(Number.isFinite(ms) && ms>at && ms<=Date.now()) at=ms
      }
      return {at,list}
    }).filter(item=>item.at).sort((a,b)=>b.at-a.at).map(item=>item.list)
    const favorites=()=>lists.filter(list=>list.some(r=>source(r).favorite))
    if(tab==='Bibliothèque'){
      const categories=el('div','','actions')
      for(const category of ['Podcasts','Livres audio','Livres','Mangas','Bonus','Favoris']) if(lists.some(list=>
        category==='Favoris'?list.some(row=>source(row).favorite):matches(list,category))) categories.append(button(category,()=>change(category)))
      const collections=new Set()
      for(const list of lists) for(const row of list) for(const value of sagaNames(row)) if(value) collections.add(value)
      if(collections.size){
        const select=el('select')
        select.setAttribute('aria-label','Sagas et collections')
        select.add(new Option('Sagas et collections',''))
        for(const name of [...collections].sort().slice(0,500)) select.add(new Option(name,name))
        select.onchange=()=>related(select.value)
        categories.append(select)
      }
      if(categories.childElementCount) body.append(categories)
    }
    function windowOf(map,offset,limit){
      const window=[]
      for(const list of map.values()){
        if(offset-->0) continue
        if(source(list[0])) window.push(list)
        if(window.length===limit) break
      }
      return window
    }
    const scoped=tab==='Accueil'?lists:tab==='Favoris'?favorites():tab==='Reprendre'?resume():tab==='À suivre'?following():tab==='Ajouts récents'?recent():lists.filter(list=>matches(list,tab))
    const custom=Object.keys(organize.state).length>0
    const base=fastHome?groups:scoped
    if(!fastCategory && !loading && progress.status!=='running' && (tab==='Accueil' || organize.panel.open || custom)){
      const organized=base && organize.draw(base,body,cards,tab==='Accueil')
      if(!organized) standard()
    }else standard()
    function standard(){
    if(fastHome){
      const rail=name=>{
        const items=shelf(name)
        cards(name,items.values(),true,items.size,true)
      }
      rail('Vérifiés')
      rail('Reprendre')
      cards('À suivre',following(shelf('À suivre').values()),true)
      if(groups.size>2){
        if(recentDirty){
          recentTop=[]
          for(const item of shelf('Ajouts récents').values()) retainRecent(item)
          recentDirty=false
        }
        cards('Ajouts récents',recentTop.map(item=>item.list),true,shelf('Ajouts récents').size,true)
      }
      rail('Favoris')
      if(!body.childElementCount && shelf('À identifier').size && !Object.values(types).some(name=>name!=='Non identifiés'&&shelf(name).size))
        body.append(button('Voir les médias à identifier',()=>change('À identifier')))
      for(const name of ['Films','Séries','Musique','Podcasts','Livres audio','Livres','Mangas','Bonus']) rail(name)

    }else if(fastCategory){
      const items=shelf(tab)
      cards(tab,windowOf(items,page*24,24),false,items.size,true)
    }else if(tab==='Accueil'){
      cards('Reprendre',resume(),true)
      cards('À suivre',following(),true)
      if(lists.length>2) cards('Ajouts récents',recent(),true)
      cards('Favoris',favorites(),true)
      for(const label of ['Films','Séries','Musique','Podcasts','Livres audio','Livres','Mangas','Bonus']) cards(label,lists.filter(list=>matches(list,label)),true)
    }else{
      const selected=tab==='Reprendre'?resume():tab==='Favoris'?favorites():tab==='À suivre'?following():tab==='Ajouts récents'?recent():lists.filter(list=>matches(list,tab))
      cards(tab,selected,false)
    }
    }
    const planned=planPage(candidates,source,fileMode.checked)
    const shown=new Set(planned.map(group=>group.id))
    for(const group of planned){
      drawCards(group.label,group.visible,true,group.total,true,group.visit,group.id)
    }
    for(const group of candidates) if(group.visit && !shown.has(group.id) && !organize.panel.open){
      body.append(button('Tout voir · '+group.label,group.visit))
      shown.add(group.id)
    }
    if(!body.childElementCount) body.append(el('p','Aucun résultat dans cette rubrique.'))
    if(lastCard && !detail){
      const target=Array.from(body.querySelectorAll('.mc-card')).find(node=>{
        const identity=cardIdentity.get(node)
        return identity && (identity.source===lastCard.source || !lastCard.perFile && identity.id===lastCard.id && identity.label===lastCard.label)
      })
      if(target){
        target.parentElement.scrollLeft=lastCard.scroll
        target.focus({preventScroll:true})
        window.scrollTo(0,lastCard.y)
      }
      lastCard=null
    }
    }
  }
  return {
    async load(){
      await job.load()
      await openSharing()
      if(closed||session.locked) return
      if(online) await connectQueue().catch(()=>actions.report())
      if(closed||session.locked) return
      initializing=false
      if(quotaSelection&&!deferredRun&&online&&config.automatic&&owner()){
        finalNote='Analyse partielle · quota de la sélection atteint'
        status()
      }
      if(!deferredRun&&progress.status!=='paused'&&scannedRevision!=null&&
        scannedRevision!==session.revision&&(followed===null||followed?.length)&&owner()){
        clearTimeout(rescan)
        rescan=setTimeout(()=>{
          rescan=undefined
          if(owner()&&!activeRun&&!deferredRun) start(followed,undefined,'drive').catch(actions.report)
        },1800)
      }
      if(!closed&&deferredRun&&deferredRun.stage!=='paused') retry({...deferredRun,retryAt:deferredRun.retryAt||Date.now()})
      scheduleAutomatic()
    },
    start,
    refresh(){
      if(appVisible===home.hidden){
        appVisible=!home.hidden
        if(appVisible) foreground()
      }
      if(intents.length) deferred?.wake().catch(()=>{if(!closed) actions.report()})
      if(closed || session.locked) return
      const next=actions.center?.()||''
      if(center!==next){
        center=next
        selection=undefined
        detail=null
        managing=false
        tab='Accueil'
        browse.reset()
        body.replaceChildren()
      }
      const changed=revision!==session.revision
      if(changed){
        // Keep mounted cards during append-only updates. Revoke stale content immediately.
        let revoked=rows.some(row=>!allowed(row))
        if(!revoked && selection?.groups){
          for(const list of selection.groups.values()){
            if(list.some(row=>!allowed(row))){revoked=true;break}
          }
        }
        stopAutomatic()
        rebuild()
        if(revoked){
          bar.querySelector('.mc-scan-reasons')?.remove()
          bar.querySelector('.mc-scan-folders')?.remove()
          browse.reset()
          art.clear()
          clearOnline()
          body.replaceChildren()
          detail=null
          nav.replaceChildren()
        }
        if(!initializing&&!deferredRun&&(followed===null||followed?.length)&&!activeRun&&progress.status!=='paused'){
          clearTimeout(rescan)
          rescan=setTimeout(()=>{
            rescan=undefined
            if(!closed&&!session.locked&&!activeRun&&!deferredRun) start(followed,undefined,'drive').catch(actions.report)
          },1800)
        }
        if(!loading){schedule();scheduleAutomatic()}
      }
      if(home.hidden){
        browse.mode(false)
        if(body.childElementCount){
          art.clear()
          clearOnline()
          body.replaceChildren()
          nav.replaceChildren()
          shortcuts.replaceChildren()
          categories.replaceChildren()
        }
      }else if(!body.childElementCount || !available) render()
    },
    close(){closed=true;lifetime.abort();channel?.close();clearInterval(pullTimer);clearTimeout(localTimer);window.removeEventListener('online',reconnect);clearTimeout(retryTimer);clearTimeout(updateTimer);selection=undefined;browse.close();home.replaceChildren();bar.replaceChildren();clearTimeout(rescan);actions.mediaProgress?.(null);stopAutomatic();deferred?.close().catch(()=>{});intents=[];configureOnline(session,settings());knownEpisodes.clear();personalAxes={};savedViews=[];reset();clearTimeout(timer);art.clear();clearOnline();job.close();rows=[];removed=[];rules=[];undo=[];queue=[];queueSet.clear()}
  }
}
