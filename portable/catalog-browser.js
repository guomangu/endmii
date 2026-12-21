import {projectPage} from './catalog-page.js'
import {displayKey,isVerified,groupStats} from './catalog-relations.js'

// Browser history carries an opaque cursor only. Titles and positions stay in this mount.
export function createBrowser({home,body,button,el,source,opaque,art,representative,title,types,render,visit,signal}){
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
  const initial=()=>({limits:{},filter:'',reserved:new Map(),sort:'',term:'',page:0})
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
      focus:node?.dataset?.focus,rails:new Map(rails().map(line=>[line.dataset.group,line.childElementCount?line.scrollLeft:positions.get(line.dataset.group)||0]))}
  }
  function restore(){
    const snapshot=trail.pop()
    if(!snapshot) return
    state=snapshot.state
    query.value=snapshot.query
    visit(state.detail,state.legacy)
    summary.scrollLeft=snapshot.x
    for(const rail of rails()) rail.scrollLeft=snapshot.rails.get(rail.dataset.group)||0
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
  }
  function refilter(filter){
    state={...state,filter,page:0,reserved:new Map(),limits:{}}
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
    const poster=el('b',Array.from(name).slice(0,35).join(''))
    poster.dataset.mark=Array.from(name)[0]||''
    poster.setAttribute('aria-hidden','true')
    const resume=list.find(r=>source(r)?.resume>0)
    const episodes=row.type==='series'?groupStats(list).episodes:0
    const info=[row.year||row.editorial?.year,audio?(row.albumArtist||row.artist):'',
      episodes?episodes+' épisode'+(episodes>1?'s':''):'',row.quality].filter(Boolean)
    node.append(poster,el('span',name),el('small',info.slice(0,2).join(' · ')||types[row.type]))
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
    art.show(poster,row)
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
  function pagination(container,items,append){
    let end=0
    const more=button('Afficher plus de groupes',next,'mc-more')
    function next(){
      more.remove()
      for(const item of items.slice(end,end+50)) append(item)
      end+=50
      if(end<items.length) container.append(more)
    }
    next()
  }
  function panel(section,f,g,offsets){
    const visit=b=>open({family:f.id,group:g.id},b)
    const box=el('article','','mc-panel'), head=el('div','','mc-panel-head')
    const h=el('h3'), line=el('div','','mc-rail')
    box.dataset.cards=String(g.visible.length)
    if(g.visible.length<=3) box.classList.add('mc-short')
    if(g.total===1 && f.id!=='resume') box.classList.add('mc-single')
    h.append(action(g.label,g.id,visit))
    const all=action('Voir tout','all:'+g.id,visit)
    all.setAttribute('aria-label','Voir tout · '+g.label)
    head.append(h,el('small',String(g.total)),all)
    line.dataset.group=opaque(g.id)
    line.setAttribute('aria-label',g.label)
    line.setAttribute('role','group')
    if(g.visible.length>1) for(const direction of [-1,1]){
      const arrow=button(direction<0?'←':'→',()=>line.scrollBy({left:direction*line.clientWidth*.85,behavior:'smooth'}),'mc-arrow')
      arrow.setAttribute('aria-label',g.label+(direction<0?' · précédent':' · suivant'))
      head.append(arrow)
    }
    box.append(head,line)
    section.append(box)
    const draw=()=>{
      if(line.childElementCount) return
      line.style.height=''
      fill(line,g.visible,g.id)
      line.scrollLeft=offsets.get(line.dataset.group)||0
    }
    draw()
    if(g.visible.length>1){
      const controls=head.querySelectorAll('.mc-arrow')
      const measure=()=>{
        if(line.childElementCount) for(const arrow of controls) arrow.hidden=line.scrollWidth<=line.clientWidth+1
      }
      requestAnimationFrame(measure)
      window.addEventListener('resize',measure,{signal:tracker.signal})
    }
    if(observer){
      const id=line.dataset.group
      line.onviewport=visible=>{
        if(visible) draw()
        else if(line.childElementCount && !line.contains(document.activeElement)){
          offsets.set(id,line.scrollLeft)
          line.style.height=line.offsetHeight+'px'
          line.replaceChildren()
        }
      }
      observer.observe(line)
    }
  }
  function family(f,offsets){
    const section=el('section','','mc-family'), head=el('div','','mc-family-head')
    const name=el('h2')
    name.append(action(f.label,'family:'+f.id,b=>open({family:f.id,group:null},b)))
    head.append(name,el('small',f.groups.length+(f.groups.length>1?' groupes':' groupe')))
    section.append(head)
    body.append(section)
    const limit=state.limits[f.id]||10, empty=[]
    for(const g of f.groups.slice(0,limit)){
      if(g.visible.length) panel(section,f,g,offsets)
      else empty.push(g)
    }
    if(empty.length){
      const index=el(empty.length>3?'details':'div','','mc-compact')
      if(empty.length>3) index.append(el('summary',empty.length+' autres groupes'))
      for(const g of empty) index.append(action(g.label+' · '+g.total,g.id,b=>open({family:f.id,group:g.id},b)))
      section.append(index)
    }
    if(limit<f.groups.length) section.append(action('Afficher 10 groupes de plus','expand:'+f.id,b=>{
      const y=b.getBoundingClientRect().top
      state.limits={...state.limits,[f.id]:limit+10}
      render()
      const current=[...body.querySelectorAll('.mc-family')].find(n=>n.firstChild.textContent.startsWith(f.label))
      const next=current?.querySelectorAll('article')[limit]
      if(next){window.scrollBy(0,next.getBoundingClientRect().top-y);next.querySelector('button')?.focus({preventScroll:true})}
    },'mc-more'))
    return section
  }
  function directory(f){
    const tools=el('div','','mc-tools'), input=el('input'), sort=el('select'), list=el('div','','mc-directory')
    input.type='search'
    input.placeholder='Rechercher un groupe'
    input.setAttribute('aria-label',input.placeholder)
    input.value=state.term
    sort.setAttribute('aria-label','Trier les groupes')
    for(const text of ['Ordre proposé','Nom','Effectif']) sort.add(new Option(text,text))
    if(state.sort) sort.value=state.sort
    tools.append(input,sort)
    body.append(tools,list)
    function draw(){
      state.term=input.value
      state.sort=sort.value
      list.replaceChildren()
      const matches=f.groups.filter(g=>g.label.toLowerCase().includes(input.value.toLowerCase().trim()))
      if(sort.value==='Nom') matches.sort((a,b)=>a.label.localeCompare(b.label,'fr'))
      if(sort.value==='Effectif') matches.sort((a,b)=>b.total-a.total)
      if(!matches.length) list.append(el('p','Aucun groupe trouvé.'))
      pagination(list,matches,g=>{
        const node=action('',g.id,b=>open({group:g.id},b))
        node.append(el('strong',g.label),el('small',String(g.total)))
        list.append(node)
      })
    }
    input.oninput=sort.onchange=draw
    draw()
  }
  function draw(lists,offsets,unknown,version){
    positions=offsets
    const key=JSON.stringify([version,state.filter,state.limits,query.value])
    if(cached?.key!==key) cached={key,plan:projectPage(lists,source,{...state,query:query.value})}
    const {plan}=cached
    state.reserved=plan.reserved
    erase.hidden=!query.value
    const sections=[]
    const filters=el('div','','mc-filters')
    for(const filter of plan.filters){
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
      const sort=el('select')
      sort.setAttribute('aria-label','Trier les œuvres')
      for(const text of ['Ordre proposé','Titre','Année','Ajout récent']) sort.add(new Option(text,text))
      if(state.sort) sort.value=state.sort
      sort.onchange=()=>{state.sort=sort.value;state.page=0;render()}
      body.append(sort)
      if(state.sort==='Titre') items.sort(([a],[b])=>title(a).localeCompare(title(b),'fr'))
      if(state.sort==='Année') items.sort(([a],[b])=>(a.year||Infinity)-(b.year||Infinity))
      if(state.sort==='Ajout récent') items.sort(([a],[b])=>new Date(source(b).importedAt||0)-new Date(source(a).importedAt||0))
      grid(items,g?.id||'library')
    }else if(f){
      body.append(el('h2',f.label+' · '+f.groups.length))
      directory(f)
    }else{
      if(plan.items.length<=4) grid(plan.items,'small')
      for(const item of plan.families){
        const jump=action(item.label,'jump:'+item.id,b=>{
          if(plan.items.length<=4) return open({family:item.id},b)
          const target=sections.find(entry=>entry.jump===b)?.section
          target?.scrollIntoView()
          target?.querySelector('button')?.focus({preventScroll:true})
        })
        summary.append(jump)
        if(plan.items.length>4) sections.push({jump,section:family(item,offsets)})
      }
    }
    const footer=el('div','','mc-footer')
    if(!state.library) footer.append(action('Toute la bibliothèque','library',b=>open({family:null,group:null,library:true},b)))
    if(unknown) footer.append(action('À identifier','unknown',b=>open({legacy:'À identifier'},b)))
    footer.append(action('Gérer la bibliothèque','manage',b=>open({legacy:'Accueil'},b)),
      button('Haut de page',()=>window.scrollTo(0,0)))
    body.append(footer)
    const find=button('',()=>{query.scrollIntoView({block:'center'});query.focus()},'mc-find')
    find.setAttribute('aria-label','Rechercher')
    summary.append(find)
    summary.hidden=!summary.firstElementChild || summary.childElementCount===1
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
  return {mode,draw,reset,close,back,stop,get hasHistory(){return !!trail.length}}
}
