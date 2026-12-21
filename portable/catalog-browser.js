import {workAsset} from './catalog-art.js'
import {technicalLabels} from './catalog-technical.js'
import {projectPage,allocate,homeGroups} from './catalog-page.js'
import {displayKey,isVerified,groupStats} from './catalog-relations.js'

// Browser history carries an opaque cursor only. Titles and positions stay in this mount.
export function createBrowser({home,body,button,el,source,folderById,opaque,art,representative,title,types,render,visit,play,signal}){
  const summary=el('nav','','mc-summary'), bar=el('div','','mc-searchbar')
  const query=el('input')
  query.type='search'
  query.placeholder='Rechercher un titre, un groupe, un artiste…'
  query.setAttribute('aria-label','Rechercher dans la médiathèque')
  summary.setAttribute('aria-label','Sommaire des médias')
  const erase=button('×',()=>{query.value='';query.oninput();query.focus()})
  erase.setAttribute('aria-label','Effacer la recherche')
  bar.append(query,erase)
  home.prepend(summary,bar)
  const initial=()=>({limits:{},filter:'',sort:'',term:'',page:0})
  let state=initial(), cached, observer, tracker, timer, positions=new Map()
  const trail=[], token=crypto.randomUUID()
  const controller=new AbortController()
  const close=()=>{
    stop()
    controller.abort()
    cached=null
    trail.length=0
    state=initial()
    query.value=''
    summary.replaceChildren()
    home.classList.remove('mc-v4')
  }
  signal.addEventListener('abort',close,{once:true})
  const rails=()=>[...body.querySelectorAll('.mc-rail')]
  function stop(){

    tracker?.abort()
    observer?.disconnect()
    clearTimeout(timer)
  }
  function capture(){
    const node=document.activeElement
    return {state,query:query.value,y:window.scrollY,x:summary.scrollLeft,
      focus:node?.dataset?.focus,focusRail:node?.closest('.mc-rail')?.dataset.group,rails:new Map(rails().map(line=>[line.dataset.group,line.childElementCount?line.scrollLeft:positions.get(line.dataset.group)||0]))}
  }
  function restore(){
    const snapshot=trail.pop()
    if(!snapshot) return
    state=snapshot.state
    query.value=snapshot.query
    visit(state.detail,state.legacy)
    summary.scrollLeft=snapshot.x
    for(const rail of rails()){
      const id=rail.dataset.group
      positions.set(id,snapshot.rails.get(id)||0)
      if(id===snapshot.focusRail) rail.onviewport?.(true)
      rail.scrollLeft=positions.get(id)
      rail.syncWindow?.()
    }
    const node=[...home.querySelectorAll('[data-focus]')].find(n=>n.dataset.focus===snapshot.focus)
    node?.focus({preventScroll:true})
    window.scrollTo(0,snapshot.y)
  }
  function back(){
    if(!trail.length) return visit()
    if(history.state?.catalog===token && history.state.depth===trail.length) history.back()
    else restore()
  }
  window.addEventListener('popstate',()=>{
    if(!home.hidden && trail.length && !signal.aborted) restore()
  },{signal:controller.signal})
  function open(patch,trigger){
    const snapshot=capture()
    if(trigger) snapshot.focus=trigger.dataset.focus
    trail.push(snapshot)
    state={...state,page:0,term:'',sort:'',detail:null,legacy:null,...patch}
    try{history.pushState({catalog:token,depth:trail.length},'')}catch{}
    if(patch.filter==='') query.value=''
    visit(state.detail,state.legacy)
    body.querySelector('button')?.focus({preventScroll:true})
    window.scrollTo(0,0)
  }
  const action=(label,id,fn,cls)=>{
    const node=button(label,()=>fn(node),cls)
    node.dataset.focus=opaque('focus:'+id)
    return node
  }
  function reset(){
    cached=null
    trail.length=0
    query.value=''
    state=initial()
    positions=new Map()
  }
  function refilter(filter){
    state={...state,filter,page:0,limits:{}}
    render()
  }
  query.oninput=()=>{
    clearTimeout(timer)
    timer=setTimeout(()=>refilter(state.filter),query.value?120:0)
  }
  function mode(enabled,detail){
    stop()
    const active=enabled && !detail
    home.classList.toggle('mc-v4',enabled)
    summary.hidden=bar.hidden=!active
    summary.replaceChildren()
    if(enabled && !detail && state.detail) state={...state,detail:null}
  }
  function card(list,group){
    const row=representative(list), file=source(row)
    if(!file) return
    const name=(row.manual?title(row):row.editorial?.name)||title(row)||types[row.type], id=displayKey(row)
    const audio=['music','audiobook','podcast'].includes(row.type)
    const node=action('',group+':'+id,b=>open({detail:id},b),'mc-card'+(audio?' mc-square':''))
    node.dataset.target=opaque(id)
    node.dataset.type=row.type
    if(isVerified(row)) node.dataset.verified='true'
    let hue=0
    for(const c of name) hue=(hue*31+c.codePointAt(0))%360
    node.style.setProperty('--hue',String(hue))
    node.dataset.art=String(hue%4)
    const poster=el('b')
    poster.dataset.mark=Array.from(name)[0]||''
    poster.setAttribute('aria-hidden','true')
    const resume=list.find(r=>source(r)?.resume>0)
    const episodes=row.type==='series'?groupStats(list).episodes:0
    const info=[row.year||row.editorial?.year,audio?(row.albumArtist||row.artist):'',
      episodes?episodes+' épisode'+(episodes>1?'s':''):'',technicalLabels(row,file).quality].filter(Boolean)
    node.append(poster,el('span',name),el('small',info.slice(0,2).join(' · ')||(home.dataset.center?file.name.split('.').pop().toUpperCase():types[row.type])))
    if(resume){
      const f=source(resume)
      if(f.media?.duration){
        const meter=el('progress')
        meter.max=f.media.duration
        meter.value=f.resume
        meter.setAttribute('aria-label','Progression de lecture')
        node.append(meter)
      }
    }
    if(resume && (group==='resume:all'||group.startsWith('["resume",'))) art.show(poster,resume,'source')
    else art.show(poster,row,['image','unknown','bonus'].includes(row.type)?'source':'work')
    return node
  }
  function fill(line,items,id){
    for(const list of items){
      const node=card(list,id)
      if(node) line.append(node)
    }
  }
  function grid(items,id){
    const line=el('div','','mc-grid')
    body.append(line)
    const start=state.page*48
    fill(line,items.slice(0,start+48),id)
    if(start+48<items.length){
      const more=button('Afficher plus de titres',()=>{
        state.page++
        fill(line,items.slice(state.page*48,state.page*48+48),id)
        if((state.page+1)*48>=items.length) more.remove()
      },'mc-more')
      body.append(more)
    }
  }
  function sagaCard(group){
    const id='saga:'+group.id
    const node=action('',id,b=>open({family:'saga',group:group.id},b),'mc-card mc-saga-card')
    node.dataset.target=opaque(id)
    node.dataset.type='saga'
    const poster=el('b')
    poster.dataset.mark=Array.from(group.label)[0]||''
    poster.setAttribute('aria-hidden','true')
    let hue=0
    for(const c of group.label) hue=(hue*31+c.codePointAt(0))%360
    node.style.setProperty('--hue',String(hue))
    node.dataset.art=String(hue%4)
    node.append(poster,el('span',group.label),el('small',group.total+(group.total===1?' titre':' titres')))
    if(group.summary?.description) node.append(el('small',group.summary.description,'mc-saga-preview'))
    if(group.local) node.append(el('small','D’après vos dossiers'))
    if(group.ambiguous) node.append(el('small','Ordre à confirmer'))
    if(group.disambiguate){
      const token=JSON.parse(group.id)
      node.append(el('small',token[1]==='entity'?token[2]:group.local?
        'Dossier · '+title(group.items[0][0]):'Étiquette'))
    }
    // Select only from the current, authorized projection. Never turn a
    // folder label into a search or persist a member as the saga's cover.
    let preview,cached
    for(const list of group.items){
      for(const row of list){
        const item=row.editorial
        if(!source(row)) continue
        if(!art.posterFor?.(row)&&(!(item?.poster||item?.image||item?.commonsTitle)||!workAsset(item))){
          // Earlier Wikidata records could have an encrypted cover but no P18 field.
          if(item?.provider==='Wikidata'&&workAsset(item)) cached??=row
          continue
        }
        if(!preview||row.id===group.coverId) preview=row
      }
      if(preview&&(!group.coverId||preview.id===group.coverId)) break
    }
    preview??=cached
    if(preview) art.show(poster,preview,'work',state=>{
      if(state!=='affichée') return
      const explicit=preview.id===group.coverId
      const name=(preview.manual?title(preview):preview.editorial?.name)||title(preview)
      node.dataset.preview=explicit?'cover':'member'
      node.setAttribute('aria-description',(explicit?'Couverture · ':'Aperçu · affiche de ')+name)
    })
    return node
  }
  function sagaSummary(summary,families){
    if(!summary) return
    const box=el('section','','mc-saga-summary')
    box.setAttribute('aria-label','Présentation de la saga')
    if(summary.description) box.append(el('p',summary.description))
    if(/^https:\/\/www\.wikidata\.org\/wiki\/Q[1-9]\d{0,14}$/.test(summary.source)){
      const link=el('a','Source · Wikidata')
      link.href=summary.source
      link.target='_blank'
      link.rel='noopener noreferrer'
      box.append(link)
    }else if(summary.description) box.append(el('small','Synthèse du catalogue'))
    const destinations=new Map()
    for(const family of families) for(const group of family.groups) destinations.set(group.id,family.id)
    for(const [axis,label] of [['directors','Réalisation'],['studios','Studios'],['genres','Genres']]){
      const row=el('div','','mc-saga-facets')
      row.dataset.axis=axis
      row.setAttribute('role','group')
      row.setAttribute('aria-label',label)
      for(const item of summary[axis]||[]){
        const family=destinations.get(item.id)
        if(family) row.append(action(item.label,'facet:'+item.id,b=>open({family,group:item.id},b),'mc-group-link'))
      }
      if(row.childElementCount){
        row.prepend(el('strong',label))
        box.append(row)
      }
    }
    if(box.childElementCount) body.append(box)
  }
  // Two inert spacers keep a continuous native scrollbar for large libraries.
  function railContent(line,g,lifetime){
    const size=g.visible.length
    const make=i=>{
      const node=g.sagas?sagaCard(g.visible[i]):card(g.visible[i],g.id)
      if(node) node.dataset.index=String(i)
      return node
    }
    const large=size>120
    let start=-1,end=-1,stride=0,gap=0
    const spacer=n=>{
      const node=el('div','','mc-rail-spacer')
      node.setAttribute('aria-hidden','true')
      node.style.flex='0 0 '+(stride*n-gap)+'px'
      return node
    }
    function paint(index,force=false){
      if(!large&&line.childElementCount) return
      if(!force&&index>=start+8&&index<end-16) return
      const first=large?Math.max(0,Math.min(index-24,size-72)):0
      const last=large?first+72:size
      if(!force&&first===start&&line.childElementCount) return
      const left=line.scrollLeft
      const existing=new Map([...line.querySelectorAll('.mc-card')].map(n=>[Number(n.dataset.index),n]))
      const focused=document.activeElement
      const nodes=[]
      if(first) nodes.push(spacer(first))
      for(let i=first;i<last;i++){
        const node=existing.get(i)||make(i)
        if(node) nodes.push(node)
      }
      if(last<size) nodes.push(spacer(size-last))
      for(const [i,node] of existing) if(i<first||i>=last) art.release?.(node)
      line.replaceChildren(...nodes)
      if(nodes.includes(focused)) focused.focus({preventScroll:true})
      start=first
      end=last
      line.scrollLeft=left
    }
    function resize(){
      if(!line.childElementCount) line.append(make(0))
      gap=parseFloat(getComputedStyle(line).columnGap)||0
      stride=line.querySelector('.mc-card').getBoundingClientRect().width+gap
      if(stride) paint(Math.floor(line.scrollLeft/stride),true)
    }
    if(large){
      line.syncWindow=()=>{if(line.childElementCount&&stride) paint(Math.floor(line.scrollLeft/stride))}
      line.addEventListener('scroll',line.syncWindow,{signal:lifetime})
      window.addEventListener('resize',()=>{if(line.childElementCount) resize()},{signal:lifetime})
    }
    line.addEventListener('keydown',event=>{
      const node=event.target.closest('.mc-card')
      if(!node) return
      const current=Number(node.dataset.index)
      const target={Home:0,End:size-1,ArrowLeft:current-1,ArrowRight:current+1}[event.key]
      if(!Number.isInteger(target)||event.altKey||event.ctrlKey||event.metaKey) return
      event.stopPropagation()
      event.preventDefault()
      if(target<0||target>=size) return
      if(large&&(target<start||target>=end)){
        line.scrollLeft=target*stride
        paint(target)
      }
      const next=line.querySelector('[data-index="'+target+'"]')
      next?.focus({preventScroll:true})
      next?.scrollIntoView({block:'nearest',inline:'nearest'})
    },{signal:lifetime})
    return ()=>large?resize():paint(0,true)
  }
  function panel(section,f,g,offsets,lifetime=tracker.signal){
    const visit=b=>open({family:f.id,group:g.sagas?null:g.id},b)
    const box=el('article','','mc-panel'), head=el('div','','mc-panel-head')
    const h=el('h3'), line=el('div','','mc-rail')
    box.dataset.cards=String(g.visible.length)
    if(g.visible.length<=3) box.classList.add('mc-short')
    if(g.total===1 && f.id!=='resume') box.classList.add('mc-single')
    h.append(action(g.label,g.id,visit))
    const all=action('Voir tout','all:'+g.id,visit)
    all.setAttribute('aria-label','Voir tout · '+g.label)
    if(g.sagas&&state.family==='saga') head.append(el('small',g.total+' saga'+(g.total===1?'':'s')))
    else head.append(h,el('small',String(g.total)),all)
    line.dataset.group=opaque(g.id)
    line.setAttribute('aria-label',g.label)
    line.setAttribute('role','group')
    if(g.visible.length>1) for(const direction of [-1,1]){
      const arrow=button(direction<0?'←':'→',()=>{
        draw()
        line.scrollBy({left:direction*line.clientWidth*.85,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
      },'mc-arrow')
      arrow.setAttribute('aria-label',g.label+(direction<0?' · précédent':' · suivant'))
      head.append(arrow)
    }
    box.append(head,line)
    section.append(box)
    const mount=railContent(line,g,lifetime)
    let measure
    const draw=()=>{
      if(line.childElementCount) return
      line.style.height=''
      mount()
      line.scrollLeft=offsets.get(line.dataset.group)||0
      line.syncWindow?.()
      requestAnimationFrame(()=>measure?.())
    }
    if(g.visible.length>1){
      const [previous,next]=head.querySelectorAll('.mc-arrow')
      measure=()=>{
        if(!line.childElementCount) return
        const range=line.scrollWidth-line.clientWidth
        previous.hidden=next.hidden=range<=1
        previous.disabled=line.scrollLeft<=1
        next.disabled=line.scrollLeft>=range-1
      }
      line.addEventListener('scroll',measure,{signal:lifetime})
      const resize=new ResizeObserver(measure)
      resize.observe(line)
      lifetime.addEventListener('abort',()=>resize.disconnect(),{once:true})
    }
    if(observer){
      const id=line.dataset.group
      line.onviewport=visible=>{
        if(lifetime.aborted||!line.isConnected) return
        if(visible) draw()
        else if(line.childElementCount && !line.contains(document.activeElement)){
          offsets.set(id,line.scrollLeft)
          line.style.height=line.offsetHeight+'px'
          art.release?.(line)
          line.replaceChildren()
        }
      }
      head.addEventListener('focusin',draw,{signal:lifetime})
      observer.observe(line)
    }else draw()
  }
  function panels(section,f,groups,offsets,lifetime){
    const links=el('div','','mc-compact')
    for(const g of groups){
      if(g.visible.length) panel(section,f,g,offsets,lifetime)
      else{
        const link=action(g.label+' · '+g.total,g.id,b=>open({family:f.id,group:g.id},b),'mc-group-link')
        link.setAttribute('aria-label','Voir tout · '+g.label)
        links.append(link)
      }
    }
    if(links.childElementCount) section.append(links)
  }
  function focusAdded(group,y){
    const next=[...body.querySelectorAll('[data-focus]')].find(n=>n.dataset.focus===opaque('focus:'+group.id))
    if(!next) return
    window.scrollBy(0,next.getBoundingClientRect().top-y)
    next.focus({preventScroll:true})
  }
  const titleCount=f=>f.titles+(f.titles===1?' titre':' titres')
  const familyCount=f=>titleCount(f)+' · '+f.groups.length+(f.groups.length===1?' groupe':' groupes')
  function family(f,offsets){
    if(f.id!=='saga') f={...f,groups:homeGroups(f)}
    const section=el('section','','mc-family'), head=el('div','','mc-family-head')
    section.dataset.family=f.id
    const name=el('h2')
    name.append(action(f.label,'family:'+f.id,b=>open({family:f.id,group:null},b)))
    if(home.dataset.center===f.label && f.groups.length===1) head.hidden=true
    head.append(name)
    if(f.catalogue){
      const all=action(titleCount(f),'titles:'+f.id,b=>open({family:f.id,group:f.catalogue.id},b),'mc-group-link')
      all.setAttribute('aria-label',f.label+' · Voir '+titleCount(f))
      head.append(all)
      if(f.groups.length>1) head.append(el('small',f.groups.length+' groupes'))
    }else head.append(el('small',familyCount(f)))
    section.append(head)
    body.append(section)
    if(f.id==='saga'){
      panel(section,f,{id:'saga:rail',sagas:true,label:'Toutes les sagas',visible:f.groups,total:f.groups.length},offsets)
      return section
    }
    const limit=state.limits[f.id]||10
    panels(section,f,f.groups.slice(0,limit),offsets)
    if(limit<f.groups.length) section.append(action('Afficher 10 groupes de plus','expand:'+f.id,b=>{
      const y=b.getBoundingClientRect().top
      state.limits={...state.limits,[f.id]:limit+10}
      render()
      focusAdded(f.groups[limit],y)
    },'mc-more'))
    return section
  }
  function directory(f,offsets){
    const tools=el('div','','mc-tools'), input=el('input'), sort=el('select'), list=el('div','','mc-directory mc-family')
    input.type='search'
    input.placeholder='Rechercher un groupe'
    input.setAttribute('aria-label',input.placeholder)
    input.value=state.term
    sort.setAttribute('aria-label','Trier les groupes')
    for(const text of ['Ordre proposé','Nom','Effectif']) sort.add(new Option(text,text))
    if(state.sort) sort.value=state.sort
    tools.append(input,sort)
    body.append(tools,list)
    let session
    tracker.signal.addEventListener('abort',()=>session?.abort(),{once:true})
    function draw(){
      session?.abort()
      session=new AbortController()
      observer?.disconnect()
      state.term=input.value
      state.sort=sort.value
      for(const rail of list.querySelectorAll('.mc-rail')) art.release?.(rail)
      list.replaceChildren()
      const matches=f.groups.filter(g=>g.label.toLowerCase().includes(input.value.toLowerCase().trim()))
      if(sort.value==='Nom') matches.sort((a,b)=>a.label.localeCompare(b.label,'fr')||a.id.localeCompare(b.id,'fr'))
      if(sort.value==='Effectif') matches.sort((a,b)=>b.total-a.total||a.id.localeCompare(b.id,'fr'))
      if(!matches.length) list.append(el('p','Aucun groupe trouvé.'))
      if(f.id==='saga'){
        if(matches.length) panel(list,f,{id:'saga:directory',sagas:true,label:'Toutes les sagas',visible:matches,total:matches.length},offsets,session.signal)
        return
      }
      const shown=matches.slice(0,(state.page+1)*10)
      allocate(shown)
      panels(list,f,shown,offsets,session.signal)
      if(shown.length<matches.length){
        const more=button('Afficher plus de groupes',()=>{
          const y=more.getBoundingClientRect().top
          for(const rail of list.querySelectorAll('.mc-rail')){
            if(rail.childElementCount) offsets.set(rail.dataset.group,rail.scrollLeft)
          }
          state.page++
          draw()
          focusAdded(matches[shown.length],y)
        },'mc-more')
        list.append(more)
      }
    }
    input.oninput=sort.onchange=()=>{state.page=0;draw()}
    draw()
  }
  function draw(lists,offsets,unknown,version){
    positions=offsets
    const key=JSON.stringify([version,state.filter,query.value])
    if(cached?.key!==key) cached={key,plan:projectPage(lists,source,{...state,folderById,query:query.value})}
    const {plan}=cached
    const center=home.dataset.center
    query.placeholder=center?'Rechercher · '+center:'Rechercher un titre, un groupe, un artiste…'
    erase.hidden=!query.value
    const sections=[]
    const filters=el('div','','mc-filters')
    for(const filter of plan.filters){
      if(center && filter.label===center && !state.filter) continue
      const b=button(filter.label,()=>{refilter(filter.id);window.scrollTo(0,0)})
      b.setAttribute('aria-pressed',String(filter.id===state.filter))
      filters.append(b)
    }
    if(query.value||state.filter) filters.append(button('Effacer les filtres',()=>{query.value='';refilter('')}))
    if(state.family||state.library){
      const previous=button('← Retour',back)
      previous.dataset.mediaBack='true'
      body.append(previous)
    }
    filters.hidden=!!center&&!query.value&&!state.filter&&filters.childElementCount<=2
    body.append(filters)
    tracker=new AbortController()
    observer=null
    if(plan.items.length>150 && globalThis.IntersectionObserver) observer=new IntersectionObserver(events=>{
      for(const e of events) e.target.onviewport?.(e.isIntersecting)
    },{rootMargin:'1000px'})
    const f=plan.families.find(x=>x.id===state.family)
    const g=f?.groups.find(x=>x.id===state.group)
    if(!plan.items.length || state.family && (!f || state.group&&!g)){
      body.append(el('p','Aucun résultat. Essayez un autre titre ou retirez les filtres.'))
    }else if(state.library || g){
      const items=(g?.items||plan.items).slice()
      body.append(el('h2',(g?f.label+' · '+g.label:'Toute la bibliothèque')+' · '+items.length))
      if(f?.id==='saga') sagaSummary(g?.summary,plan.families)
      const sort=el('select')
      sort.setAttribute('aria-label','Trier les œuvres')
      for(const text of ['Ordre proposé','Titre','Année','Ajout récent']) sort.add(new Option(text,text))
      if(state.sort) sort.value=state.sort
      sort.onchange=()=>{state.sort=sort.value;state.page=0;render()}
      body.append(sort)
      const tie=(a,b)=>a.id.localeCompare(b.id,'fr')
      if(state.sort==='Titre') items.sort(([a],[b])=>title(a).localeCompare(title(b),'fr',{numeric:true})||tie(a,b))
      if(state.sort==='Année') items.sort(([a],[b])=>(a.year||Infinity)-(b.year||Infinity)||tie(a,b))
      if(state.sort==='Ajout récent') items.sort(([a],[b])=>new Date(source(b).importedAt||0)-new Date(source(a).importedAt||0)||tie(a,b))
      if(play&&f?.id==='saga') body.append(button('Lire la saga',()=>play(items.map(representative))))
      grid(items,g?.id||'library')
    }else if(f){
      body.append(el('h2',f.label+' · '+familyCount(f)))
      directory(f,offsets)
    }else{
      // Check genre coverage before mounting the current page of rails.
      const pages=plan.families.map(item=>homeGroups(item).slice(0,state.limits[item.id]||10))
      allocate(pages.flat())
      for(const [index,item] of plan.families.entries()){
        const jump=action(item.label,'jump:'+item.id,b=>{
          const target=sections.find(entry=>entry.jump===b)?.section
          if(!target) return open({family:item.id,group:null},b)
          target.scrollIntoView()
          target?.querySelector('button')?.focus({preventScroll:true})
        })
        summary.append(jump)
        if(item.id==='saga'||pages[index].some(g=>g.visible.length)) sections.push({jump,section:family(item,offsets)})
        else body.append(action(item.label+' · '+titleCount(item),'compact:'+item.id,
          b=>open({family:item.id,group:item.catalogue?.id||null},b),'mc-group-link'))
      }
    }
    const footer=el('div','','mc-footer')
    if(!state.library) footer.append(action('Toute la bibliothèque','library',b=>open({family:null,group:null,library:true},b)))
    if(center && plan.pending) footer.append(action('À identifier · '+plan.pending,'unknown',
      b=>open({family:'unknown',group:'unknown:all',library:false,filter:''},b)))
    else if(!center && unknown) footer.append(action('À identifier','unknown',b=>open({legacy:'À identifier'},b)))
    footer.append(action('Gérer la bibliothèque','manage',b=>open({legacy:'Accueil'},b)),
      button('Haut de page',()=>window.scrollTo(0,0)))
    body.append(footer)
    const find=button('',()=>{query.scrollIntoView({block:'center'});query.focus()},'mc-find')
    find.setAttribute('aria-label','Rechercher')
    summary.append(find)
    summary.hidden=summary.childElementCount<=(center?2:1)
    let current
    function track(){
      const bottom=summary.getBoundingClientRect().bottom+12
      find.hidden=bar.getBoundingClientRect().bottom>bottom
      let target=sections[0]?.jump
      for(const {jump,section} of sections) if(section.getBoundingClientRect().top<=bottom) target=jump
      if(current===target) return
      current?.removeAttribute('aria-current')
      current=target
      current?.setAttribute('aria-current','true')
      if(current){
        const delta=current.getBoundingClientRect().left-summary.getBoundingClientRect().left
        if(delta<0||delta+current.offsetWidth>summary.clientWidth) summary.scrollLeft+=delta
      }
    }
    window.addEventListener('scroll',track,{signal:tracker.signal,passive:true})
    track()
  }
  function memberships(list){
    const row=el('nav','','mc-strip mc-memberships')
    row.setAttribute('aria-label','Groupes de cette œuvre')
    for(const f of projectPage([list],source,{folderById}).families){
      for(const g of f.groups){
        if(g.id===f.id+':all'||f.id==='resume'||f.id==='favorite') continue
        const chip=action(g.label,'member:'+g.id,b=>open({family:f.id,group:g.id,library:false,filter:''},b))
        chip.setAttribute('aria-label',f.label+' · '+g.label)
        row.append(chip)
      }
    }
    return row
  }
  return {mode,draw,reset,close,back,stop,memberships,get hasHistory(){return !!trail.length}}
}
