import {organizer} from './catalog-organize.js'
import {isVerified,displayKey,groupStats,relatedSources,linkWork,separate,canLink,memberships,setEdition,unlinkWork} from './catalog-relations.js'
import {artworkView} from './catalog-art.js'
import {compareRows} from './catalog-engine.js'
import {createJob,legacySource} from './catalog-job.js'
import {batchPanel,autoEnrich} from './catalog-batch.js'
import {settings,profiles,matchesFacets,requestPlan,eligibleSource} from './catalog-plan.js'
import {resumeSearches,syncKnowledge} from './catalog-transport.js'
import {providerMatrix,wikipediaCredit,renderAdditionalCredit} from './catalog-additional.js'
import {localDetails,queryTitle,onlinePanel,clearOnline,creditUrl,configureOnline,onlineStats,purgeOnline,readKnownEpisodes} from './catalog-online.js'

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
const types={book:'Livres',manga:'Mangas',film:'Films',series:'Séries',music:'Musique',podcast:'Podcasts',audiobook:'Livres audio',unknown:'Non identifiés',bonus:'Bonus'}
const audio=type=>['music','podcast','audiobook'].includes(type)
const title=r=>audio(r.type) && r.album || r.title || r.name
const review=r=>r.review || r.conflicts?.length || r.type==='unknown'
const key=r=>r.group || r.id
export function mount(session,actions){
  const home=document.getElementById('catalog-home'), bar=document.getElementById('catalog-progress')
  let rows=[], progress={}, closed=false, reduced=false, page=0, tab='Accueil', detail, timer, lastCard
  const art=artworkView(session)
  let removed=[], rules=[]
  const services=[...providerMatrix,{id:'commons',label:'Wikimedia Commons',enabled:true}]
  const availableServices=services.filter(item=>item.enabled).map(item=>item.id)
  let batchController, automaticController, automaticTimer, writingAutomatic=false, runSignature
  const autoStatus=el('small','','mc-auto')
  autoStatus.setAttribute('role','status')
  const emptyAxes=Object.freeze({})
  let personalAxes=emptyAxes
  let config=settings(), applied, taskId, savedViews=[], planLists, knownEpisodes=new Map()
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
  let catalogVersion=0, queryToken=0, queryCache, activeEdit=false, pendingRender=false
  const cardIdentity=new WeakMap()
  function shelf(name){
    if(!shelves.has(name)) shelves.set(name,new Map())
    return shelves.get(name)
  }
  function updateRow(row){
    const previous=byId.get(row.id)
    if(previous===row && !row.removed) return
    if(previous){
      const id=displayKey(previous), list=groups.get(id)
      const position=list.indexOf(previous)
      if(position>=0) list.splice(position,1)
      if(!list.length) groups.delete(id)
      byId.delete(row.id)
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
    organize.invalidate()
    build++
    extras=0
    ambiguous=new Set()
    sidecars=new Map()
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
  function rebuild(){
    reset()
    revision=session.revision
    if(closed || home.hidden) return
    available=true
    const token=build
    let offset=0
    function step(later=false){
      if(token!==build || closed || session.revision!==revision) return
      const start=performance.now()
      while(offset<rows.length){
        updateRow(rows[offset++])
        if(offset%128===0 && performance.now()-start>6) break
      }
      loading=offset<rows.length
      catalogVersion++
      if(loading) setTimeout(()=>step(true),0)
      if(later && !loading){schedule();scheduleAutomatic()}
    }
    step()
  }
  function schedule(){
    if(home.hidden || closed || detail || activeEdit) return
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
    if(home.hidden || delta==null || !available || revision!==session.revision){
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
      for(const row of delta) updateRow(row)
    }
  }
  let deferred, opening, intents=[], suspending=false
  const deferredPanel=el('details','','mc-config mc-deferred')
  // Only use live, authorized index fields. Neither the active section nor a
  // mounted card is a condition for an explicitly authorized 24-hour retry.
  function resolveIntent(intent){
    if(!online || closed || suspending || session.locked || session.signal.aborted ||
      !intent || !taskId || intent.taskId!==taskId || !config.providers.includes(intent.provider) ||
      !['tvmaze','wikidata'].includes(intent.provider) || !intent.ids?.length) return false
    const wanted=new Set(intent.ids)
    const list=available && !loading && revision===session.revision?
      intent.ids.map(id=>byId.get(id)):rows.filter(row=>wanted.has(row.id))
    if(list.length!==wanted.size || list.some(row=>!row)) return false
    const lookup=id=>session.catalogEntry?session.catalogEntry(id):actions.index()?.get(id)
    let known=false
    for(const row of list){
      if(!allowed(row) || row.pinned || row.removed || review(row) || row.rejectedGroups?.length ||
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
      paintQueue()
    }}).then(async value=>{
      if(closed){await value.close();return}
      deferred=value
      return value
    }).catch(error=>{opening=null;throw error})
    return opening
  }
  async function enqueue(intent){
    if(!resolveIntent(intent)) throw new Error('Choix périmé.')
    const service=await connectQueue()
    if(!service || !resolveIntent(intent)) throw new Error('Choix périmé.')
    await service.add(intent)
  }
  async function stopSearches(){
    suspending=true
    batchController?.abort()
    clearOnline()
    try{
      const service=deferred || (opening && await opening)
      await service?.cancelAll()
    }finally{suspending=false}
  }
  function paintQueue(){
    if(closed) return
    const visible=intents.filter(resolveIntent)
    const heading=el('summary','Recherches différées')
    deferredPanel.replaceChildren(heading,el('p',visible.length+' demande(s) · Reprise autorisée pendant 24 h maximum.'))
    if(!visible.length) return
    deferredPanel.append(button('Annuler toutes les recherches',stopSearches))
    for(const intent of visible){
      const section=el('article')
      const status={waiting:'En attente',running:'Recherche en cours',done:'Terminée',failed:'Échec'}
      section.append(el('strong',intent.term+' · '+intent.provider),el('p',status[intent.status]||'En attente'))
      if(intent.status==='waiting' && intent.retryAt && Number.isFinite(new Date(intent.retryAt).getTime())) section.append(el('small','Nouvel essai · '+new Date(intent.retryAt).toLocaleString('fr')))
      if(intent.reason){
        const reason={network:'Réseau indisponible',interrupted:'Interruption',budget:'Plafond atteint',storage:'Stockage indisponible',denied:'Autorisation refusée',limit:'Service temporairement limité'}
        section.append(el('p',reason[intent.reason]||'Opération interrompue'))
      }
      if(intent.status==='done' && !intent.results?.length) section.append(el('p','Aucun résultat.'))
      for(const item of intent.results||[]){
        if(!creditUrl(item)) continue
        section.append(el('p',[item.name,item.year].filter(Boolean).join(' · ')),credit(item),
          button('Associer ce résultat',async()=>{
            if(!resolveIntent(intent) || !intents.some(entry=>entry.id===intent.id)) return stale()
            const list=intent.ids.map(id=>byId.get(id))
            if(!list.every(row=>row && source(row))) return stale()
            await associate(list,{...item,selectedAt:Date.now()})
            await deferred?.cancel(intent.id)
          }))
      }
      section.append(button(['failed','done'].includes(intent.status)?'Effacer cette recherche':'Annuler cette recherche',()=>deferred?.cancel(intent.id)))
      deferredPanel.append(section)
    }
  }
  function stopAutomatic(){
    clearTimeout(automaticTimer)
    automaticController?.abort()
    automaticController=null
    autoStatus.textContent=''
    runSignature=undefined
  }
  function scheduleAutomatic(){
    if(session.access!=='owner' || closed || home.hidden || loading || !available || !online || !config.automatic ||
      !groups.size || progress.status==='running' || automaticController) return
    const signature=JSON.stringify([taskId,applied,revision])
    if(signature===runSignature) return
    clearTimeout(automaticTimer)
    automaticTimer=setTimeout(()=>runAutomatic(signature),350)
  }
  async function runAutomatic(signature){
    if(closed || home.hidden || !online || !config.automatic || session.locked ||
      loading || progress.status==='running' || automaticController || revision!==session.revision) return
    runSignature=signature
    const controller=automaticController=new AbortController()
    const {signal}=controller
    const valid=()=>!closed && !signal.aborted && online && config.automatic && revision===session.revision
    const eligible=row=>valid() && row && byId.get(row.id)===row && source(row) && !privateFolder(row) &&
      !row.manual && !row.pinned && !row.editorial && !review(row) && !row.rejectedGroups?.length
    try{
      autoStatus.textContent='Recherche des fiches…'
      const report=({examined,matched,ambiguous,errors})=>{
        if(valid()) autoStatus.textContent=matched+(matched===1?' fiche associée':' fiches associées')+' · '+examined+(examined===1?' fichier examiné':' fichiers examinés')+
          (ambiguous?' · '+ambiguous+' à vérifier':'')+(errors?' · '+errors+' erreurs':'')
      }
      // Snapshot the keys, because updating a row can remove and reinsert its group.
      const ids=[...groups.keys()]
      function* candidates(){
        for(const id of ids){
          if(!valid()) return
          const list=groups.get(id)
          if(list?.length) yield list.slice()
        }
      }
      const result=await autoEnrich({session,groups:candidates(),config,allowed:eligible,taskId,signal,
        progress:report,accept:async(list,item)=>{
          if(!list.length || !list.every(eligible)) return false
          writingAutomatic=true
          try{
            return await job.saveAutomatic(withEditorial(list,item),()=>list.every(eligible) && current(list))
          }finally{writingAutomatic=false}
        }})
      if(result) report(result)
    }catch{
      if(valid()) autoStatus.textContent='Recherche interrompue. Vérifiez vos sources dans Plan et suivi.'
    }finally{
      if(automaticController===controller){
        automaticController=null
        if(pendingRender) schedule()
      }
    }
  }
  let migration=false, legacy=false
  const job=createJob(session,{onError:actions.report,onChange:data=>{
    if(closed) return
    const scanning=progress.status==='running'
    rows=data.rows
    migration=!!data.state?.previousCatalog
    if(data.delta==null || migration || data.delta.some(legacySource)) legacy=!migration && rows.some(legacySource)
    removed=data.removed||[]
    rules=(data.state?.folderRules||[]).filter(rule=>rule.parent && session.hasEntry(rule.parent))
    progress=data.progress
    excluded=new Set(data.state?.excludedFolders||[])
    undo=(data.state?.undo||[]).filter(op=>op.before.every(allowed))
    config=settings(data.state?.onlineConfig||{profile:'standard'},availableServices)
    if(taskId!==data.state?.metadataTaskId) stopAutomatic()
    taskId=data.state?.metadataTaskId
    online=config.enabled && typeof taskId==='string' && !!taskId
    config.enabled=online
    if(personalAxes!==(data.state?.localAxes||emptyAxes)){
      personalAxes=data.state?.localAxes||emptyAxes
      organize.invalidate()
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
    invalidate(data.delta)
    if(intents.length) deferred?.wake().catch(()=>{if(!closed) actions.report()})
    if(writingAutomatic && data.delta?.length && data.delta.every(row=>row.editorial?.automatic)){
      pendingRender=true
      return
    }
    status()
    if(progress.status==='running'){
      stopAutomatic()
      if(!body.querySelector('.mc-card') && groups.size && tab==='Accueil' && !search.value && !filter.selectedIndex && !timer) schedule()
      else if(!body.querySelector('.mc-card')) timer??=setTimeout(()=>{timer=null;schedule()},450)
    }else{
      clearTimeout(timer)
      timer=null
      scheduleAutomatic()
      if(scanning && data.delta!=null && session.revision===revision) schedule()
      else render()
    }
  }})
  function button(label,fn,cls=''){
    const b=el('button',label,cls)
    b.type='button'
    b.onclick=async()=>{try{if(!closed) await fn()}catch{if(!closed) actions.report()}}
    return b
  }
  function status(){
    const {status,processed,total,partial}=progress
    bar.hidden=!status || status==='idle'
    bar.dataset.status=status||'idle'
    if(status!=='done') bar.removeAttribute('data-expanded')
    const line=el('div','','actions')
    const summary=el('strong',({running:'Analyse en cours',paused:'Analyse suspendue',done:'Analyse terminée'}[status]||'Médias')+
      ' · '+(processed||0)+(total!=null && !partial?' / '+total:'')+' fichiers examinés'+(partial?' · Couverture partielle':''))
    summary.setAttribute('role','status')
    if(progress.error) summary.append(' · '+progress.error)
    if(status==='done'){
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
      if(status==='running') line.append(button('Suspendre',()=>job.pause()))
      if(status==='paused') line.append(button('Reprendre',()=>job.resume()))
      if(['running','paused'].includes(status)) line.append(button('Annuler',()=>job.cancel()))
      else line.append(button('Fermer',()=>{bar.hidden=true}))
      if(home.hidden) line.append(button('Voir dans Médias',actions.show,'mc-show'))
    }
    if(!reduced && progress.counts){
      const c=progress.counts
      line.append(el('small',c.classified+' classés · '+c.review+' à vérifier · '+c.unknown+' inconnus · '+c.auxiliary+' annexes · '+c.ignored+' écartés · '+c.errors+' erreurs'))
    }
    if(!online && !reduced && status==='done') line.append(el('small','Sur cet appareil · Aucune recherche externe automatique. Options en ligne dans Médias.'))
    const active=bar.contains(document.activeElement)?document.activeElement.textContent:null
    bar.replaceChildren(line)
    if(active) Array.from(line.querySelectorAll('button')).find(item=>item.textContent===active)?.focus({preventScroll:true})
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
    saved.append(label,button('Enregistrer cette vue',async()=>{
      const title=name.value.trim()
      if(!title){name.focus();return}
      const item={title,organization:organize.state,tab,term:search.value.slice(0,200),filter:filter.value,perFile:fileMode.checked,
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
  const manage=el('details','','mc-manage'), management=el('div','','actions')
  manage.append(el('summary','Gérer la bibliothèque'),management)
  const updates=button('Afficher les nouveautés',()=>render())
  updates.hidden=true
  function showUpdates(){updates.hidden=false}
  advanced.insertBefore(filter,criteria)
  toolbar.append(search,organize.panel,advanced)
  home.replaceChildren(categories,toolbar,nav,autoStatus,updates,body,manage)
  home.addEventListener('focusout',()=>{
    if(pendingRender) queueMicrotask(()=>{if(pendingRender) schedule()})
  },{signal:session.signal})
  function change(name){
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
  async function reidentify(list){
    const revision=session.revision, target=detail
    const proposals=await job.start(list.map(r=>r.id),{preview:true})
    if(closed || target!==detail || home.hidden || !Array.isArray(proposals)) return
    if(revision!==session.revision || !current(list)) return stale()
    clearOnline()
    art.clear()
    const old=new Map(list.map(row=>[row.id,row]))
    const valid=proposals.filter(row=>old.has(row.id) && allowed(row) && !old.get(row.id).conflicts?.length)
    const selection=new Set(valid.filter(row=>!review(row) && !old.get(row.id).manual))
    const panel=el('div'), confirm=button('Confirmer',async()=>{
      if(revision!==session.revision || !current(list)) return stale()
      const chosen=[...selection]
      if(!chosen.length) return
      await save(chosen.map(row=>({...row,watched:!!old.get(row.id).watched})),chosen.map(row=>old.get(row.id)))
    },'primary')
    function update(){
      confirm.disabled=!selection.size
      confirm.textContent='Remplacer les associations ('+selection.size+')'
    }
    let offset=0
    const more=button('Voir la suite',append)
    function append(){
      more.remove()
      for(const row of valid.slice(offset,offset+40)){
        const before=old.get(row.id)
        const label=el('label',row.name+' · '+title(before)+' → '+title(row)+' · '+row.reason+
          (before.manual?' · Remplace un choix manuel':''))
        const box=el('input')
        box.type='checkbox'
        box.checked=selection.has(row)
        box.onchange=()=>{if(box.checked) selection.add(row);else selection.delete(row);update()}
        label.prepend(box)
        panel.append(label)
      }
      offset+=40
      if(offset<valid.length) panel.append(more)
    }
    append()
    update()
    panel.className='mc-proposals'
    body.replaceChildren(el('h3','Réidentifier · '+valid.length+' proposition(s)'),
      el('p','Les remplacements retirent les corrections et les fiches en ligne des fichiers cochés. Les originaux restent inchangés.'),
      panel,confirm,button('Annuler',render))
  }
  function edit(list,suggestion){
    if(list.length>200){
      body.replaceChildren(el('p','Limitez la correction à 200 sources. Utilisez la sélection dans Bibliothèque.'),button('Retour à la bibliothèque',()=>change('Bibliothèque')))
      return
    }
    activeEdit=true
    const first=list[0], form=el('form','','mc-edit')
    const fields={}
    const type=el('select')
    for(const [id,label] of Object.entries(types)) type.add(new Option(label,id,false,id===first.type))
    function add(id,label,value,numeric=false){
      const field=id==='type'?type:el('input'), wrapper=el('label',label)
      if(id!=='type'){
        field.type=numeric?'number':'text'
        if(numeric){field.min=0;field.max=99999}
        field.maxLength=200
        field.value=value??''
      }
      fields[id]=field
      wrapper.append(field)
      form.append(wrapper)
    }
    add('type','Catégorie')
    add('title','Titre',list.length===1?first.title||first.name:title(first))
    fields.title.required=true
    add('season','Saison',first.season,true)
    add('album','Album, émission ou livre',first.album)
    add('saga','Saga',first.saga)
    add('collection','Collection',first.collection)
    add('edition','Édition',first.edition)
    if(list.length===1){
      add('episodes','Épisode',first.episodes?.[0],true)
      add('artist','Artiste',first.artist)
      add('disc','Disque',first.disc,true)
      add('track','Piste',first.track,true)
    }
    const initial=Object.fromEntries(Object.entries(fields).map(([id,input])=>[id,input.value]))
    if(suggestion){
      type.value='series'
      fields.title.value=suggestion.title
      fields.season.value=suggestion.season
      fields.episodes.value=suggestion.episode
    }
    const prefix=el('input')
    if(first.parent && list.every(r=>r.parent===first.parent) && session.hasEntry(first.parent)){
      const rule=el('label','Préfixe exact pour suggérer cette série dans ce dossier')
      prefix.maxLength=80
      prefix.minLength=3
      prefix.placeholder='Facultatif · 3 caractères minimum'
      rule.append(prefix)
      form.append(rule)
    }
    const shift=el('input')
    if(list.length>1){
      const offset=el('label','Décaler les épisodes ou pistes')
      shift.type='number'
      shift.min=-9999
      shift.max=9999
      shift.value=0
      offset.append(shift)
      form.append(offset)
    }
    const preview=el('div','','mc-preview'), confirm=el('button','Prévisualiser','primary')
    form.append(preview,confirm,button('Annuler',render))
    let pending
    form.oninput=event=>{
      if(preview.contains(event.target)) return
      pending=null
      confirm.disabled=false
      preview.replaceChildren()
      confirm.textContent='Prévisualiser'
    }
    form.onsubmit=async event=>{
      event.preventDefault()
      if(pending){
        const selected=pending.filter(p=>p.box.checked && !p.box.disabled)
        if(!selected.length) return
        const options={}
        if(prefix.value){
          const sample=selected[0].after
          if(sample.type!=='series' || !Number.isInteger(sample.season) || !sample.parent ||
            !session.hasEntry(sample.parent) || !selected.every(item=>item.after.season===sample.season &&
              source(item.before)?.name.startsWith(prefix.value)) || prefix.value.trim().length<3){
            preview.querySelector('.mc-rule-warning')?.remove()
            preview.prepend(el('p','Une règle exige une série, une saison commune et un préfixe exact partagé par les sources cochées.','mc-rule-warning'))
            return
          }
          const rule={parent:sample.parent,prefix:prefix.value,type:'series',title:sample.title,season:sample.season}
          options.folderRules=[rule,...rules.filter(r=>r.parent!==rule.parent || r.prefix!==rule.prefix)].slice(0,100)
        }
        confirm.disabled=true
        try{await save(selected.map(p=>p.after),selected.map(p=>p.before),options)}catch{confirm.disabled=false;actions.report()}
        return
      }
      const patch={}
      for(const [id,input] of Object.entries(fields)){
        if(input.value===initial[id]) continue
        const value=input.value.trim()
        if(id==='episodes') patch.episodes=value?[+value]:[]
        else patch[id]=value && input.type==='number'?+value:value||null
      }
      const chosenType=patch.type||first.type, chosenTitle=fields.title.value.trim()
      if(!chosenTitle) return
      const regroup=list.length>1 || patch.type || patch.album!==undefined || (patch.title && !audio(chosenType))
      if(list.length>1){
        patch.type=chosenType
        if(!audio(chosenType)) patch.title=chosenTitle
        else patch.album=fields.album.value.trim()||chosenTitle
      }
      const match=suggestion && chosenTitle===suggestion.title && rows.find(r=>source(r) && r.type==='series' &&
        !review(r) && !r.manual && r.parent===first.parent && r.title===chosenTitle && r.season===Number(fields.season.value))
      const group=match?match.group:regroup?JSON.stringify(['manual',chosenType,crypto.randomUUID()]):first.group
      const delta=Number(shift.value)||0
      const slots=new Map()
      function identifiers(row){
        if(row.type==='series') return (row.episodes||[]).map(n=>'s'+row.season+'e'+n)
        if(audio(row.type) && row.track!=null) return ['d'+(row.disc??1)+'t'+row.track]
        return []
      }
      const editedIds=new Set(list.map(r=>r.id))
      function register(row){
        for(const slot of identifiers(row)) slots.set(slot,(slots.get(slot)||0)+1)
      }
      if(match || !regroup) for(const row of rows) if(source(row) && row.group===group && !editedIds.has(row.id)) register(row)
      pending=list.map(before=>{
        const after={...before,...patch,group,manual:true,review:false,reason:'Choisi par vous',conflicts:[]}
        if(list.length>1 && audio(chosenType)) after.title=before.title
        if(after.artist!==before.artist) delete after.artistEditorial
        if(after.type!==before.type || after.title!==before.title || after.album!==before.album) delete after.editorial
        let issue=''
        if(delta){
          if(chosenType==='series' && before.episodes?.length) after.episodes=before.episodes.map(n=>n+delta)
          else if(audio(chosenType) && Number.isInteger(before.track)) after.track=before.track+delta
          else issue='Numéro absent'
          const numbers=chosenType==='series'?after.episodes||[]:[after.track]
          if(numbers.some(n=>!Number.isInteger(n) || n<1 || n>99999)) issue='Numéro hors limites'
        }
        if(before.rejectedGroups?.includes(group)) issue='Fusion précédemment refusée'
        if(before.conflicts?.length) issue='Résolvez d’abord le conflit'
        if(!issue) register(after)
        return {before,after,issue,box:el('input')}
      })
      const describeRow=row=>[title(row),row.season!=null?'S'+row.season:'',row.episodes?.length?'Ép. '+row.episodes.join(', '):'',row.track?'Piste '+row.track:'',row.edition].filter(Boolean).join(' · ')
      const summary=el('p'), table=el('div','','mc-proposals')
      const update=()=>{
        const count=pending.filter(p=>p.box.checked).length
        confirm.disabled=!count
        summary.textContent=count+' / '+pending.length+' source(s) → '+types[chosenType]+' · '+chosenTitle+' · Classement verrouillé. Les originaux restent inchangés.'
      }
      for(const {before,after,issue,box} of pending){
        const collision=identifiers(after).some(slot=>slots.get(slot)>1)
        const warning=issue || (collision?'Collision de numéros':list.length>1 && review(before)?'À vérifier':'')
        box.type='checkbox'
        box.checked=!warning
        box.disabled=!!issue
        box.onchange=update
        const label=el('label')
        label.append(box,el('span',before.name+' · '+describeRow(before)+' → '+describeRow(after)+(warning?' · '+warning:'')))
        table.append(label)
      }
      preview.replaceChildren(summary,table)
      update()
      confirm.textContent='Valider le classement'
    }
    art.clear()
    clearOnline()
    body.replaceChildren(el('h3','Corriger le classement'),form)
    type.focus()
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
      art.show(info,subject)
    }
    if(online && config.providers.includes('wikidata') && !entries.some(row=>privateFolder(row)||row.pinned)) onlinePanel(panel,name,session.signal,
      bio=>save(entries.map(row=>({...row,artistEditorial:bio,manual:true})),entries),
      'artist',art.forRow(subject),item,{session,groupId:'artist:'+key(first),taskId})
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
        art.show(cover,row)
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
    const stamp=item?.observedAt||item?.selectedAt
    if(stamp && Number.isFinite(new Date(stamp).getTime())) fact('Date de référence',new Date(stamp).toLocaleDateString('fr'))
    if(item?.rating!=null && item.ratingScale) fact('Note · '+item.provider,item.rating+' / '+item.ratingScale)
    panel.append(facts,button('Corriger les informations',()=>edit([row])))
    return panel
  }
  function describe(list){
    const first=list[0], item=first.editorial, group=el('div','','mc-feature')
    const poster=el('div'), details=el('div')
    group.append(poster,details)
    body.append(group)
    if(creditUrl(first.editorial)) poster.className='mc-cover'
    art.show(poster,first)
    const stats=groupStats(list)
    const {duration:seconds,durationsKnown:measured,episodes}=stats
    const facts=[types[first.type],first.year,first.edition,first.compilation?'Compilation':'',
      episodes?episodes+' épisode(s) disponibles ici':'',
      stats.tracks?stats.tracks+' piste(s)':'',
      stats.sizesKnown?stats.bytes.toLocaleString('fr')+' octets sur '+stats.sizesKnown+' fichier(s)':'',
      measured?Math.round(seconds/60)+' min mesurées sur '+measured+' source(s)':'']
    details.append(el('p',facts.filter(Boolean).join(' · ')))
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
    for(const name of new Set([first.collection,first.saga,item?.saga])) if(name) links.append(button(name,()=>related(name)))
    details.append(links,information(first))
    if(!creditUrl(item)) return
    const values=[item.name,item.language,item.country,item.dates,...(item.genres||[])].filter(Boolean)
    details.append(el('p',values.join(' · ')),el('p',item.summary||''),credit(item))
    biography(details,item)
    if(item.cast?.length){
      const people=el('details')
      people.append(el('summary','Distribution'))
      for(const person of item.cast.slice(0,40)){
        people.append(button([person.name,person.role].filter(Boolean).join(' · '),()=>related(person.name)))
        if(person.bio) people.append(el('p',person.bio))
      }
      details.append(people)
    }
    if(item.tracks?.length){
      const tracks=el('details')
      tracks.append(el('summary','Liste éditoriale des pistes'))
      for(const name of item.tracks.slice(0,200)) tracks.append(el('p',name))
      details.append(tracks)
    }
    details.append(button('Retirer la fiche en ligne',()=>forget(list,'editorial')))
  }
  function identities(list){
    const choices=new Map()
    for(const row of list){
      if(!source(row) || !creditUrl(row.editorial)) continue
      choices.set(creditUrl(row.editorial),row.editorial)
    }
    return choices
  }
  function withEditorial(list,item){
    return list.map(row=>{
      const editorial={...item}
      if(item.episodes) editorial.episodes=item.episodes.filter(e=>
        e.season===row.season && row.episodes?.includes(e.number))
      return item.automatic?{...row,editorial}:{...row,manual:true,editorial}
    })
  }
  function associate(list,item){
    if(identities(list).size>1) return stale()
    return save(withEditorial(list,{...item,automatic:false}),list)
  }
  function showDetail(list){
    list.sort(compareRows)
    const first=list[0]
    const back=button('← Retour',()=>{
      detail=null;render()

    })
    body.append(back,el('h3',title(first)))
    describe(list)
    body.append(organize.links(list,save,()=>{resetFilters();search.value='';tab='Bibliothèque'}))
    if(extras || sidecars.size || list.some(row=>row.sidecarOverflow)){
      const folders=new Set(list.map(r=>r.parent))
      const context=extras?rows:sidecars.values()
      function* local(){
        for(const row of context) if(folders.has(row.parent) && source(row)) yield row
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
      tools.append(button('Lire dans l’ordre',()=>play(list),'primary'),button('Mélanger',()=>{
        const shuffled=list.slice()
        for(let i=shuffled.length-1;i>0;i--){
          const j=Math.floor(Math.random()*(i+1))
          ;[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]]
        }
        play(shuffled)
      }))
    }
    if(list.length>1) tools.append(button('Corriger le groupe',()=>edit(list)))
    tools.append(button('Ajouter à la file',()=>enqueuePlayback(list)),
      button('Actualiser',()=>job.start(list.map(r=>r.id))),
      button('Réidentifier',()=>reidentify(list)))
    if(session.access==='owner') tools.append(button('Ajouter à une liste',()=>playlist(list)))
    body.append(tools)
    const confirmed=identities(list)
    const matching=list.filter(row=>!row.editorial && !row.pinned && !row.conflicts?.length &&
      !row.rejectedGroups?.length && !review(row) && !row.manual)
    if(matching.length && confirmed.size<=1){
      for(const row of rows){
        if(!row.editorial || !source(row) || row.type!==first.type || key(row)!==key(first)) continue
        if(creditUrl(row.editorial)) confirmed.set(creditUrl(row.editorial),row.editorial)
        if(confirmed.size>1) break
      }
      if(confirmed.size===1){
        const known=confirmed.values().next().value
        tools.append(button('Rattacher localement à '+(known.name||title(first))+' · '+matching.length,()=>{
          if(!rows.some(row=>source(row) && row.editorial===known)) return stale()
          return associate(matching,known)
        }))
      }
    }
    const targets=list.filter(row=>eligibleSource(row) && source(row) && !privateFolder(row))
    const reusable=targets.filter(row=>row.editorial?.provider==='Wikidata' && creditUrl(row.editorial))
    if(reusable.length && confirmed.size===1){
      const valid=()=>!closed && tools.isConnected && !home.hidden && revision===session.revision &&
        reusable.every(row=>source(row) && byId.get(row.id)===row)
      const fields=['facts','universes','studios','countries','languages','directors','artists','sagas','genres']
      void localDetails(session,reusable[0].editorial,valid).then(data=>{
        if(!data || !valid()) return
        const changed=[], before=[]
        for(const row of reusable){
          const editorial={...row.editorial}
          for(const key of fields) if(data[key]?.length && !editorial[key]?.length) editorial[key]=data[key]
          if(JSON.stringify(editorial)!==JSON.stringify(row.editorial)){
            changed.push({...row,editorial})
            before.push(row)
          }
        }
        if(changed.length) tools.append(button('Compléter les groupes depuis le cache',()=>{
          if(!valid()) return stale()
          return save(changed,before)
        }))
      }).catch(()=>{}) // An absent or unreadable cache leaves the original record usable.
    }
    const candidate=targets.find(row=>creditUrl(row.editorial))||targets[0]||first
    const query=audio(candidate.type)?candidate.album||candidate.title:candidate.title
    knownEpisodes=new Map()
    if(first.editorial?.provider==='TVmaze' && creditUrl(first.editorial)){
      const valid=()=>!closed && !home.hidden && tools.isConnected && source(first) && session.revision===revision
      const placeholders=knownEpisodes
      void readKnownEpisodes(session,first.editorial,valid).then(entries=>{
        if(!valid() || knownEpisodes!==placeholders) return
        for(const entry of entries||[]) placeholders.set(entry.season+'-'+entry.number,entry)
        for(const node of body.querySelectorAll('[data-episode]')) fillEpisode(node)
      }).catch(()=>{})
    }
    if(['music','series','film','audiobook'].includes(first.type) && !review(candidate) && query){
      const panel=el('div')
      body.append(panel)
      panel.append(button(first.pinned?'Permettre les actualisations':'Ne jamais actualiser',()=>
        save(list.map(row=>({...row,manual:true,pinned:!first.pinned})),list)))
      if(confirmed.size>1) panel.append(el('p','Plusieurs identités confirmées. Séparez ces versions avant toute recherche.'))
      else if(!online) panel.append(el('p','Mode local activé. Modifiez le choix « Sur cet appareil » pour proposer une recherche.'))
      else if(!targets.length && list.some(row=>row.pinned)) panel.append(el('p','Cette fiche est épinglée.'))
      else if(!targets.length && list.some(privateFolder)) panel.append(el('p','Recherche en ligne désactivée pour ce dossier.'))
      else if(targets.length){
        if(targets.length!==list.length) panel.append(el('p',targets.length+' fichiers admissibles sur '+list.length))
        onlinePanel(panel,query,session.signal,item=>associate(targets,item),candidate.type,
          art.forRow(candidate),candidate.editorial,{session,groupId:key(candidate),taskId,ids:targets.map(row=>row.id),enqueue,
            composer:candidate.composer,acceptComposer:item=>save(targets.map(row=>({...row,manual:true,composerEditorial:item})),targets)})
      }
    }
    const groups=new Map()
    for(const row of list){
      const label=row.season!=null?'Saison '+row.season:row.absolute!=null?'Numérotation absolue':row.disc!=null?(row.type==='audiobook'?'Partie ':'Disque ')+row.disc:row.edition||'Versions'
      if(!groups.has(label)) groups.set(label,[])
      groups.get(label).push(row)
    }
    for(const [name,items] of groups){
      const section=el('details')
      section.open=groups.size===1 || items===groups.values().next().value
      section.append(el('summary',name+' · '+items.length+' source(s) disponibles ici'))
      let offset=0
      const more=button('Voir la suite',append)
      section.append(more)
      function append(){
        for(const row of items.slice(offset,offset+30)) section.insertBefore(version(row),more)
        offset+=30
        more.hidden=offset>=items.length
      }
      if(section.open) append()
      section.ontoggle=()=>{if(section.open && !offset) append()}
      body.append(section)
    }
  }
  function play(list){
    const entries=list.map(source)
    if(entries.every(Boolean)) return actions.play(entries)
  }
  function relations(row){
    const panel=el('details')
    panel.append(el('summary','Œuvres et éditions'))
    let loaded=false
    panel.ontoggle=()=>{
      if(!panel.open || loaded || !source(row)) return
      loaded=true
      const edition=el('input')
      edition.value=row.edition||''
      edition.maxLength=200
      edition.setAttribute('aria-label','Nom de l’édition')
      panel.append(edition,button('Enregistrer l’édition',()=>save([setEdition(row,edition.value)],[row])))
      const groups=new Map()
      for(const other of rows) if(source(other) && other.type===row.type && !groups.has(key(other))) groups.set(key(other),other)
      for(const {group,edition:name} of memberships(row)){
        if(group===key(row) || !groups.has(group)) continue
        const target=groups.get(group)
        panel.append(button('Dissocier · '+title(target)+(name?' · '+name:''),()=>save([unlinkWork(row,group)],[row])))
      }
      const find=el('input'), choices=el('select'), summary=el('p')
      find.type='search'
      find.placeholder='Chercher une œuvre du même type'
      find.setAttribute('aria-label',find.placeholder)
      choices.setAttribute('aria-label','Œuvre de destination')
      const confirm=button('Confirmer le rattachement',async()=>{
        const target=groups.get(choices.value)
        if(!target || !current([row,target]) || !canLink(row,target)) return stale()
        const next=linkWork(row,target,{edition:edition.value,additional:additional.checked})
        await save([next],[row])
      })
      const additional=el('input'), label=el('label','Conserver aussi l’œuvre actuelle')
      additional.type='checkbox'
      additional.checked=true
      label.prepend(additional)
      function explain(){
        const target=groups.get(choices.value)
        summary.textContent=target?row.name+' → '+title(target)+(additional.checked?' · Lien supplémentaire':' · Remplacement du lien principal'):''
        confirm.disabled=!target
      }
      function suggest(){
        const term=strip(find.value.trim())
        choices.replaceChildren(new Option('Choisir une œuvre',''))
        for(const [id,target] of groups){
          if(!canLink(row,target)) continue
          const text=[title(target),target.year,target.artist,target.edition,source(target)?.name].filter(Boolean).join(' · ')
          if(!strip(text).includes(term)) continue
          choices.add(new Option(text,id))
          if(choices.length>50) break
        }
        explain()
      }
      find.oninput=suggest
      choices.onchange=additional.onchange=explain
      suggest()
      panel.append(find,choices,label,summary,confirm)
    }
    return panel
  }
  function fillEpisode(node){
    const entry=knownEpisodes.get(node.dataset.episode)
    if(entry) node.textContent=[entry.name,entry.airdate,'TVmaze · CC BY-SA'].filter(Boolean).join(' · ')
  }
  function version(row){
    const file=source(row), panel=el('article','','mc-version')
    if(!file) return panel
    const number=row.episodes?.length?'Ép. '+row.episodes.join(', '):row.track?'Piste '+row.track:''
    panel.append(el('strong',[number,row.artist,row.title].filter(Boolean).join(' · ')))
    const path=[file.name], seen=new Set()
    for(let id=file.parent;id && !seen.has(id) && seen.size<64;){
      seen.add(id)
      const dir=actions.index()?.get(id)
      if(!dir || !allowed(dir)) break
      path.unshift(dir.name)
      id=dir.parent
    }
    panel.append(el('p',path.join(' / ')),el('small',[file.size!=null?file.size.toLocaleString('fr')+' octets':'',row.reason].filter(Boolean).join(' · ')))
    if(file.media) panel.append(el('p','Mesuré · '+Math.round(file.media.duration)+' s'+(file.media.width?' · '+file.media.width+' × '+file.media.height:'')))
    const neighbors=(row.sidecarCandidates||[]).filter(id=>session.hasEntry(id))
      .map(id=>actions.index()?.get(id)).filter(entry=>entry && entry.parent===file.parent)
    if(row.sidecarOverflow || neighbors.length){
      panel.append(el('p',(row.sidecarOverflow || ambiguous.has(row.id)?'Annexes ambiguës':'Annexes possibles par nom')+
        (neighbors.length?' · '+neighbors.map(entry=>entry.name).join(' · '):'')))
    }
    const details=[row.arc,row.part?'Partie '+row.part:'',row.absolute!=null?'Numéro absolu '+row.absolute:''].filter(Boolean)
    if(details.length) panel.append(el('p',details.join(' · ')))
    if(row.evidence?.length){
      const notes=el('details')
      notes.append(el('summary','Indices de classement'+(row.score!=null?' · '+row.score+(row.score===1?' indice':' indices'):'')))
      for(const reason of row.evidence.slice(0,20)) notes.append(el('p',reason))
      panel.append(notes)
    }
    if(row.indications?.length) panel.append(el('p','Indiqué dans le nom · '+row.indications.map(i=>i.value).join(' · ')))
    if(row.type==='series') for(const number of row.episodes||[]){
      if(row.editorial?.episodes?.some(e=>e.season===row.season && e.number===number)) continue
      const text=el('small')
      text.dataset.episode=row.season+'-'+number
      fillEpisode(text)
      panel.append(text)
    }
    for(const episode of row.editorial?.episodes||[]) panel.append(el('p',[episode.title,episode.date].filter(Boolean).join(' · ')))
    if(row.edition || row.date) panel.append(el('small',[row.edition,row.date].filter(Boolean).join(' · ')))
    const controls=el('div','','actions')
    controls.append(button('Dans la file',()=>enqueuePlayback([row])),button('Lire',()=>play([row]),'primary'),
      button('Afficher dans Fichiers',()=>{if(source(row)) actions.reveal(file)}),
      button('Corriger l’identification',()=>edit([row])),
      button('Isoler cette version',()=>save([separate(row)],[row])),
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
    panel.append(privacy)
    if(row.type!=='unknown' && !row.conflicts?.length) panel.append(relations(row))
    if(row.type==='series' && !row.manual && !row.conflicts?.length){
      const rule=rules.find(rule=>rule.parent===file.parent && file.name.startsWith(rule.prefix))
      if(rule) controls.append(button('Suggestion du dossier · '+rule.title,()=>edit([row],{...rule,episode:row.episodes?.[0]??''})))
    }
    if(row.suggestion && !row.manual) controls.append(button('Examiner la suggestion · '+row.suggestion.title,()=>edit([row],row.suggestion)))
    if(file.resume>0) panel.append(el('p','Reprise à '+Math.floor(file.resume/60)+' min '+Math.floor(file.resume%60)+' s'))
    if(row.type==='series' && row.season>0 && row.episodes?.length && !review(row)){
      controls.append(button(row.watched?'Marquer à revoir':'Marquer comme vu',()=>save([{...row,watched:!row.watched}],[row])))
    }
    if(row.artist && row.type==='music') controls.append(button(row.artist,()=>showArtist(row.artist)))
    if(row.conflicts?.length){
      controls.append(el('strong','Conflit de classement'))
      for(const candidate of [row,...row.conflicts]) controls.append(button('Conserver '+title(candidate)+' · '+(candidate.season??''),()=>save([{...candidate,id:row.id,conflicts:[],manual:true}],[row])))
    }
    panel.append(controls)
    return panel
  }
  async function persistPolicy(next){
    stopAutomatic()
    clearOnline()
    art.clear()
    // Revoke immediately, even when the subsequent encrypted commit fails.
    online=false
    configureOnline(session,settings())
    applied=undefined
    try{
      await stopSearches()
      await job.save([],{onlineConfig:settings(next,availableServices),
        metadataTaskId:taskId||crypto.randomUUID()})
    }catch(error){
      config=settings()
      render()
      throw error
    }
  }
  function privacyPanel(){
    const consent=el('details','','mc-config'), switches=el('div','','actions')
    consent.append(el('summary',online?'Fiches et illustrations en ligne':'Identifier mes médias'),
      el('p','Le classement reste local. Une demande confirmée transmet le titre ou l’identifiant de l’œuvre aux services choisis. Les images peuvent révéler votre adresse IP. Le retrait arrête les demandes sans rappeler les données déjà envoyées.'))
    for(const mode of [false,true]){
      const option=button(mode?'Proposer les recherches en ligne':'Sur cet appareil uniquement',()=>
        persistPolicy({...config,automatic:false,enabled:mode,providers:mode&&!online?['tvmaze','wikidata']:config.providers}))
      option.setAttribute('aria-pressed',String(online===mode))
      switches.append(option)
    }
    consent.append(el('p','Services proposés à l’activation · TVmaze et Wikidata. Les associations automatiques nécessitent une autorisation distincte.'),switches)
    if(!online && session.access==='owner'){
      consent.append(el('p','Pour compléter la bibliothèque, envoyer automatiquement les titres reconnus à TVmaze et Wikidata. Ces services voient votre adresse IP. Aucun fichier ni chemin de dossier n’est envoyé.'),
        button('Autoriser les fiches automatiques',()=>persistPolicy({...config,enabled:true,automatic:true,
          providers:['tvmaze','wikidata']}),'primary'))
    }
    if(online){
      if(session.access==='owner') consent.append(el('p','Avec votre accord, les titres admissibles sont envoyés aux services sélectionnés. Seules les correspondances fiables sont associées. Les dossiers exclus et corrections restent protégés.'),
        button(config.automatic?'Désactiver les associations automatiques':'Activer les associations automatiques',
          ()=>persistPolicy({...config,automatic:!config.automatic}),'primary'))
      const profile=el('select'), budget=el('div','','mc-edit'), inputs={}, providers={}
      profile.setAttribute('aria-label','Profil de consommation')
      for(const [id,title] of Object.entries({economy:'Économe',standard:'Standard',rich:'Compléter une fiche'})){
        profile.add(new Option(title,id,false,id===config.profile))
      }
      function limits(values){
        budget.replaceChildren()
        for(const [id,label] of Object.entries({group:'Par groupe',task:'Par sélection',providers:'Sources par groupe',daily:'Appels sur 24 h',imageBytes:'Images sur 24 h (Mio)'})){
          const wrapper=el('label',label), input=el('input')
          const scale=id==='imageBytes'?1048576:1
          input.type='number'
          input.min='1'
          input.max=profiles[profile.value][id]/scale
          input.required=true
          input.value=values[id]/scale
          wrapper.append(input)
          inputs[id]=input
          budget.append(wrapper)
        }
      }
      limits(config.limits)
      profile.onchange=()=>limits(profiles[profile.value])
      consent.append(profile,budget,el('p','Les reprises et pages supplémentaires consomment le budget. Modifier ces plafonds ne réinitialise pas les dépenses.'))
      for(const service of services){
        const label=el('label',service.label+' · '+(service.reason||'Images Wikidata, selon leur licence'))
        const field=el('input')
        field.type='checkbox'
        field.disabled=!service.enabled
        field.checked=service.enabled && config.providers.includes(service.id)
        providers[service.id]=field
        label.prepend(field)
        consent.append(label)
      }
      consent.append(button('Appliquer les limites et autorisations',()=>{
        const limits={}
        for(const [id,input] of Object.entries(inputs)){
          if(!input.reportValidity()) return
          limits[id]=Number(input.value)*(id==='imageBytes'?1048576:1)
        }
        const selected=availableServices.filter(id=>providers[id]?.checked)
        return persistPolicy({enabled:true,automatic:config.automatic,profile:profile.value,limits,providers:selected})
      },'primary'))
    }
    nav.append(consent)
    return consent
  }
  function monitoringPanel(consent){
    const panel=el('details','','mc-config'), report=el('div'), overview=el('div'), goal=el('select')
    goal.setAttribute('aria-label','Objectif du plan')
    for(const [id,label] of Object.entries({essential:'Identités manquantes',summary:'Sans résumé',image:'Sans référence d’image',refresh:'Toutes les fiches'})) goal.add(new Option(label,id))
    const count=online?config.providers.length:0
    const explanation=!online?'Mode local · aucune recherche en ligne. Activez les recherches dans les réglages pour choisir vos sources.':
      count===0?'Recherches en ligne activées, aucune source autorisée. Cochez les sources souhaitées et appliquez vos choix.':
      count+' source'+(count===1?' autorisée':'s autorisées')+' sur '+availableServices.length+' disponibles sur cet appareil.'
    const manage=button('Gérer les sources',()=>{
      panel.open=false
      consent.open=true
      const summary=consent.querySelector('summary')
      summary.focus({preventScroll:true})
      summary.scrollIntoView({block:'start'})
    })
    panel.append(el('summary','Plan et suivi'),el('h3','Sources de métadonnées'),el('p',explanation),manage,
      el('h3','Plan local'),goal,overview,el('h3','Consommation observée'),report)
    let generation=0
    function estimate(){
      batchController?.abort()
      batchController=new AbortController()
      const signal=batchController.signal
      const token=++generation
      if(!panel.open) return
      const filtered=fileMode.checked || filter.selectedIndex!==0 || search.value.trim() || Object.values(facets).some(input=>input.value.trim())
      if(!detail && filtered && !planLists){
        overview.textContent='Filtrage en cours. Actualisez le bilan après la recherche.'
        return
      }
      const input=detail && groups.has(detail)?[groups.get(detail)]:planLists||{[Symbol.iterator]:()=>groups.values()}
      const perFile=!detail && fileMode.checked
      const selectionTab=tab, selectionDetail=detail
      function* selected(){
        const selectedFiles=new Map()
        for(const list of input){
          if(!list.length || !selectionDetail && Object.values(types).includes(selectionTab) && types[list[0].type]!==selectionTab) continue
          if(!selectionDetail && selectionTab==='Artistes' && list[0].type!=='music') continue
          if(!selectionDetail && selectionTab==='Vérifiés' && !list.some(isVerified)) continue
          if(!selectionDetail && selectionTab==='À identifier' && !list.some(review)) continue
          if(!selectionDetail && selectionTab==='Favoris' && !list.some(row=>source(row)?.favorite)) continue
          if(perFile){
            const id=displayKey(list[0])
            if(!selectedFiles.has(id)) selectedFiles.set(id,[])
            selectedFiles.get(id).push(list[0])
          }else if(identities(list.filter(eligibleSource)).size<=1) yield list
        }
        for(const list of selectedFiles.values()) if(identities(list.filter(eligibleSource)).size<=1) yield list
      }
      const visible=row=>!!source(row) && !privateFolder(row)
      const allowed=row=>!signal.aborted && panel.isConnected && panel.open && online &&
        !row.pinned && !row.rejectedGroups?.length && !review(row) && byId.get(row.id)===row && visible(row)
      const plan=requestPlan(selected(),config,visible,goal.value)
      overview.textContent='Estimation locale…'
      function step(){
        if(!panel.open || !panel.isConnected || token!==generation || signal.aborted || closed) return
        const start=performance.now()
        while(true){
          const {value,done}=plan.next()
          if(done){
            const distribution=[...value.types].map(([type,n])=>(types[type]||'Autres')+' · '+n).join(' / ')
            overview.replaceChildren(el('p',value.files+' fichiers · '+value.groups+' groupes · '+distribution),
              el('p',value.local+' déjà renseignés · '+value.review+' à vérifier · '+value.excluded+' exclus ou sans service · '+value.eligible+' admissibles · '+value.isolated+' fichiers écartés'),
              el('strong','De 0 à '+value.limit+' appels de métadonnées · Images à la demande'),
              el('p','Estimation avant consultation du cache et des dépenses antérieures. Aucun appel n’est lancé par ce bilan.'))
            for(const [id,n] of value.providers) overview.append(el('p',id+' · '+n+' groupe(s)'))
            if(online && value.limit && !signal.aborted){
              const batch=el('div')
              overview.append(batch)
              batchPanel(batch,{session,groups:selected(),config,allowed,taskId,signal,enqueue,goal:goal.value,
                accept:async(list,item)=>{
                  if(!list.length || !list.every(allowed) || !current(list)) return stale()
                  await associate(list,item)
                }})
            }
            break
          }
          if(performance.now()-start>6){setTimeout(step,0);break}
        }
      }
      step()
    }
    function refreshReport(){
      if(!panel.open || closed) return
      const stats=onlineStats(session)||{}
      const meters=el('dl','','mc-facts')
      for(const [key,title] of Object.entries({sent:'Départs HTTP',retries:'Reprises',limited:'Limitations HTTP 429',unavailable:'Indisponibilités HTTP 503',notModified:'Réponses HTTP 304',merged:'Mutualisés',deferred:'Différés',hits:'Résultats réutilisés',negative:'Absences réutilisées',revalidated:'Revalidations',errors:'Erreurs',active:'En cours',queued:'En attente',images:'Images',bytes:'Octets observés'})){
        meters.append(el('dt',title),el('dd',Number.isFinite(stats[key])?stats[key].toLocaleString('fr'):'Inconnu'))
      }
      report.replaceChildren(meters,el('p','Les compteurs de session ne mesurent pas les prévols ou redirections invisibles au navigateur.'))
      for(const {id,label,enabled,reason} of services){
        const service=el('details'), counts=stats.byProvider?.[id]??stats.byProvider?.get?.(id)
        const status=!enabled?'indisponible':!online?'mode local':config.providers.includes(id)?'autorisé':'non autorisé'
        service.append(el('summary',label+' · '+status))
        service.append(el('p',reason||'Illustrations liées à Wikidata'))
        if(enabled){
          service.append(el('p','Départs observés · '+(counts?.sent??counts??0)))
          if(!['itunes','coverart'].includes(id)) service.append(button('Vider les réponses de '+label,async()=>{
            await purgeOnline(session,id)
            if(!closed) service.append(el('p','Réponses effacées. Les fiches validées restent accessibles et peuvent être retirées individuellement.'))
          }))
        }
        report.append(service)
      }
    }
    function refresh(){estimate();refreshReport()}
    if(online){paintQueue();panel.append(deferredPanel)}
    panel.append(button('Actualiser le bilan',refresh))
    if(online) panel.append(button('Nouvelle sélection',async()=>{
      if(!window.confirm('Clore la sélection actuelle et commencer une nouvelle tâche ? Les limites sur 24 h restent inchangées.')) return
      batchController?.abort()
      clearOnline()
      await stopSearches()
      await job.save([],{metadataTaskId:crypto.randomUUID()})
    }))
    panel.ontoggle=refresh
    goal.onchange=estimate
    nav.append(panel)
  }
  function render(){
    batchController?.abort()
    art.clear()
    if(closed || home.hidden) return
    if(!available || session.revision!==revision) rebuild()
    scheduleAutomatic()
    const railOffsets=new Map()
    for(const rail of body.querySelectorAll('.mc-rail')) railOffsets.set(rail.getAttribute('aria-label'),rail.scrollLeft)
    updates.hidden=true
    activeEdit=pendingRender=false
    queryToken++
    nav.replaceChildren()
    management.replaceChildren()
    const tabScroll=categories.scrollLeft
    categories.replaceChildren()
    organize.panel.hidden=!!detail || tab==='Artistes'
    for(const name of ['Accueil',...(shelf('Vérifiés').size?['Vérifiés']:[]),'Films','Séries','Musique','Artistes','Bibliothèque','À identifier']){
      const item=button(name,()=>change(name))
      item.setAttribute('aria-pressed',String(tab===name))
      categories.append(item)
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
    if(rules.length){
      const panel=el('details')
      panel.append(el('summary','Suggestions de dossier'))
      for(const rule of rules){
        const folder=actions.index()?.get(rule.parent)
        if(folder && allowed(folder)) panel.append(button('Oublier · '+folder.name+' / '+rule.prefix+' → '+rule.title,
          ()=>job.save([],{folderRules:rules.filter(item=>item!==rule)})))
      }
      nav.append(panel)
    }
    if((legacy || migration) && progress.status!=='running'){
      const panel=el('details')
      panel.append(el('summary',migration?'Vérifier le nouveau classement':'Classement RC29 détecté'))
      if(migration){
        panel.append(el('p','Le retour restaure les anciens classements automatiques des sources inchangées. Les décisions manuelles restent prioritaires.'),
          button('Restaurer le classement RC29',()=>job.finishMigration(true)))
        if(progress.status!=='paused') panel.append(button('Valider le nouveau classement',()=>job.finishMigration(false)))
      }else panel.append(el('p','La prochaine analyse conserve le classement actuel pour permettre un retour.'),
        button('Réexaminer les anciennes fiches',()=>job.start(rows.filter(legacySource).map(row=>row.id))))
      nav.append(panel)
    }
    monitoringPanel(privacyPanel())

    if(session.access==='owner') management.append(el('p','Retrouvez les fiches en ligne compatibles sur vos autres appareils sans les télécharger à nouveau. Les fichiers restent à leur place.'),button('Partager les fiches téléchargées entre mes appareils',async()=>{
      const result=await syncKnowledge(session)
      if(!closed) management.append(el('small',result.imported+' importées · '+result.exported+' exportées · '+result.purged+' purgées'))
    }))
    if(session.access==='owner') management.append(el('p','Retrouvez vos associations et corrections sur vos autres appareils. Les axes personnels restent ici.'),button('Synchroniser mes classements',async()=>{
      await job.sync()
      if(!closed) management.append(el('small','Synchronisation terminée'))
    }))
    manage.hidden=!management.childElementCount
    clearOnline()
    body.replaceChildren()
    if(loading){
      const notice=el('small','Chargement progressif de la médiathèque…')
      notice.setAttribute('role','status')
      nav.append(notice)
    }
    planLists=null
    const term=strip(search.value.trim())
    if(detail && groups.has(detail)){
      const primary=groups.get(detail).filter(source)
      if(!primary.length){detail=null;return render()}
      showDetail(primary)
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
    if(!groups.size){
      if(progress.status==='running' || loading) body.append(el('p','Recherche des premiers médias…'))
      else{
        const start=el('section','','mc-welcome')
        start.append(el('h2','Retrouvez vos films, séries et albums'),
          el('p','Le classement utilise les noms des fichiers et des dossiers. Vos originaux restent à leur place.'))
        if(progress.status!=='paused') start.append(button('Classer tous les fichiers',()=>job.start(null),'primary'))
        start.append(button('Choisir un dossier',actions.files))
        body.append(start)
      }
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
            searching.remove()
            draw(lists)
            return
          }
          if(!filtered) lists.push(list)
          else{
            const hits=list.filter(r=>source(r) && accepts(r) && (!term ||
            matchesText(strip([r.title,r.artist,r.album,r.year,r.name,r.arc,r.part,r.absolute,r.date,r.aliases?.join(' '),r.saga,r.collection,r.author,r.edition,r.narrator,r.composer,r.editorial?.saga,r.editorial?.genres?.join(' '),r.editorial?.language,r.editorial?.cast?.map(p=>p.name).join(' '),r.editorial?.name,r.indications?.map(i=>i.value).join(' ')].join(' ')),term)))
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
    planLists=filtered?lists:null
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
    function cards(label,items,rail,total=items.length,windowed=false,visit){
      if(!items.length) return
      const heading=el('div','','actions'), line=el('div','',rail?'mc-rail':'mc-grid')
      heading.append(el('h3',label+' · '+total))
      if(visit && !organize.panel.open){
        const more=button('Tout voir',visit)
        more.setAttribute('aria-label','Tout voir · '+label)
        heading.append(more)
      }
      if(rail && total>2){
        for(const direction of [-1,1]){
          const arrow=button(direction<0?'←':'→',()=>line.scrollBy(direction*line.clientWidth,0))
          arrow.setAttribute('aria-label',label+(direction<0?' · précédent':' · suivant'))
          heading.append(arrow)
        }
        if(total>12 && !visit) heading.append(button('Tout voir',()=>change(label)))
      }
      const start=rail?0:page*24
      line.setAttribute('aria-label',label)
      line.setAttribute('role','group')
      for(const list of windowed?items:items.slice(start,start+(rail?12:24))){
        const row=list[0]
        const card=button('',()=>{
          lastCard={id:displayKey(row),label,scroll:line.scrollLeft,y:window.scrollY}
          detail=displayKey(row);render()
          body.querySelector('button')?.focus()
        },'mc-card')
        cardIdentity.set(card,{id:displayKey(row),label})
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
        const episode=['Reprendre','À suivre'].includes(label) && row.episodes?.length?'S'+row.season+' · Ép. '+row.episodes.join(', '):''
        if(label==='À suivre') card.onclick=()=>play([row])
        card.append(el('b',fileMode.checked?row.name:title(row)),el('small',[episode,row.year,row.artist,list.length>1?list.length+' fichiers':types[row.type]].filter(Boolean).join(' · ')))
        line.append(card)
        art.show(card.querySelector('b'),row)
      }
      body.append(heading,line)
      if(rail && railOffsets.has(label)) line.scrollLeft=railOffsets.get(label)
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
        if(!seen) continue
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
      for(const list of lists) for(const row of list) for(const value of [row.saga,row.collection,row.editorial?.saga]) if(value) collections.add(value)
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
    if(tab==='Bibliothèque' || tab==='À identifier'){
      const selection=new Set()
      const editSelected=button('Corriger la sélection',()=>edit([...selection]))
      editSelected.disabled=true
      const picker=el('details')
      picker.append(el('summary','Sélectionner plusieurs fichiers'),editSelected)
      const candidates=lists.filter(list=>matches(list,tab)).slice(page*24,page*24+24)
      let offset=0
      const items=candidates.flat().filter(accepts)
      function more(){
        for(const row of items.slice(offset,offset+50)){
          const label=el('label',row.name)
          const input=el('input')
          input.type='checkbox'
          input.onchange=()=>{
            if(input.checked && selection.size>=200){
              input.checked=false
              editSelected.textContent='Corriger la sélection (200 maximum)'
              return
            }
            if(input.checked) selection.add(row)
            else selection.delete(row)
            editSelected.disabled=!selection.size
            editSelected.textContent='Corriger la sélection ('+selection.size+')'
          }
          label.prepend(input)
          picker.append(label)
        }
        offset+=50
        if(offset<items.length){
          const next=button('Voir plus de fichiers',()=>{next.remove();more()})
          picker.append(next)
        }
      }
      picker.ontoggle=()=>{if(picker.open && !offset) more()}
      if(items.length) body.append(picker)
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
    const base=fastHome?(groups.size>3000 && !organize.panel.open && !custom && !organize.selected?null:groups):scoped
    if(!fastCategory && !loading && progress.status!=='running' && (tab==='Accueil' || organize.panel.open || custom)){
      const organized=base && organize.draw(base,body,cards,tab==='Accueil')
      if(organized) planLists=organized
      if(!organized) standard()
    }else standard()
    function standard(){
    if(fastHome){
      const picks=shelf('Vérifiés')
      if(picks.size && groups.size<=3000 && !organize.panel.open && !custom){
        const row=picks.values().next().value?.find(r=>isVerified(r) && source(r))
        if(row){
          const hero=el('article','','mc-feature')
          const cover=el('div','','mc-cover'), feature=el('div')
          const item=row.editorial
          feature.append(el('small',['Fiche vérifiée',types[row.type],item.year||row.year].filter(Boolean).join(' · ')),
            el('h2',item.name||title(row)))
          if(item.summary) feature.append(el('p',item.summary))
          feature.append(button('Voir la fiche',()=>{detail=displayKey(row);render();body.querySelector('button')?.focus()},'primary'))
          hero.append(feature,cover)
          body.prepend(hero)
          art.show(cover,row)
        }
      }
      const rail=name=>{
        const items=shelf(name)
        cards(name,windowOf(items,0,12),true,items.size,true)
      }
      if(groups.size>3000 && picks.size){
        const prior=Array.from(body.childNodes)
        rail('Vérifiés')
        body.append(...prior)
      }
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
      if(!base) organize.draw(null,body,cards,true)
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
      planLists=selected
      cards(tab,selected,false)
    }
    }
    if(!body.childElementCount) body.append(el('p','Aucun résultat dans cette rubrique.'))
    if(lastCard && !detail){
      const target=Array.from(body.querySelectorAll('.mc-card')).find(node=>{
        const identity=cardIdentity.get(node)
        return identity?.id===lastCard.id && identity.label===lastCard.label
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
      if(!closed && online) await connectQueue().catch(()=>actions.report())
    },
    start:roots=>job.start(roots),
    refresh(){
      if(intents.length) deferred?.wake().catch(()=>{if(!closed) actions.report()})
      if(home.hidden){
        stopAutomatic()
        batchController?.abort()
        reset()
        art.clear()
        clearOnline()
        body.replaceChildren()
        nav.replaceChildren()
        categories.replaceChildren()
        management.replaceChildren()
      }else if(!available || revision!==session.revision) render()
    },
    close(){closed=true;stopAutomatic();deferred?.close().catch(()=>{});intents=[];deferredPanel.replaceChildren();batchController?.abort();configureOnline(session,settings());knownEpisodes.clear();personalAxes={};savedViews=[];planLists=null;reset();clearTimeout(timer);art.clear();clearOnline();job.close();rows=[];removed=[];rules=[];undo=[];queue=[];queueSet.clear()}
  }
}
