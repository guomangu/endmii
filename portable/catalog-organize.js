import {customAxis,axisLabel,createIndex,queue} from './catalog-views.js'

const defaults=['universe','saga','collection','anime','genre','scene','artist','album','director','actor','country','studio','resolution','tag']
const presets={
  cinema:['Cinéphile',{groupBy:'director',subgroupBy:'genre',filters:{type:['Films']},sort:'year'}],
  series:['Séries et animés',{groupBy:'series',subgroupBy:'season',filters:{type:['Séries']},sort:'episode'}],
  music:['Musique',{groupBy:'genre',subgroupBy:'artist',filters:{type:['Musique']},sort:'track'}],
  reading:['Lecture',{groupBy:'author',subgroupBy:'collection',filters:{type:['Livres','Mangas','Livres audio']}}],
  family:['Famille',{groupBy:'tag',subgroupBy:'genre'}],
  personal:['Fichiers personnels',{groupBy:'folder',sort:'recent'}],
  technical:['Technique',{groupBy:'resolution',subgroupBy:'codec'}]
}
const toggle=(items=[],key)=>items.includes(key)?items.filter(item=>item!==key):[key,...items]
const firstPage=()=>window.matchMedia('(max-width: 640px)').matches?4:6

// Keep references to authorized rows only until the next catalog invalidation.
export function organizer({el,button,source,refresh,play,enqueue,saveView,localAxes,saveAxes}){
  let state={}, selected='', limit=firstPage(), cached, open=false, trail=[], categoriesOpen=false
  const panel=el('details','','mc-organize')
  const summary=el('summary','Organiser'), controls=el('div','','mc-organizer')
  panel.append(summary,controls)
  panel.ontoggle=()=>{
    if(panel.open){open=true;refresh()}else open=false
  }
  function visit(patch){
    trail.push({state,selected,limit})
    apply(patch,true)
  }
  function back(){
    const previous=trail.pop()
    state=previous.state
    selected=previous.selected
    limit=previous.limit
    refresh()
  }
  function apply(patch,keep=false){
    if(!keep) trail=[]
    state=patch
    selected=''
    limit=firstPage()
    refresh()
  }
  function preferences(){
    const {order,pinAxes,collapseAxes,hideAxes,pinned,hidden}=state
    return {order,pinAxes,collapseAxes,hideAxes,pinned,hidden}
  }
  function select(label,options,value,change){
    const wrapper=el('label',label), field=el('select')
    for(const [id,text] of Object.entries(options)) field.add(new Option(text,id))
    field.value=value
    field.onchange=()=>change(field.value)
    wrapper.append(field)
    controls.append(wrapper)
    return field
  }
  function available(index){
    const axes=index.axes
    const options=[...defaults,...Object.keys(axes).filter(id=>id.startsWith('custom:'))].filter(axis=>axes[axis] && index.values(axis).length)
    return [...new Set([...(state.order||[]).filter(axis=>options.includes(axis)),...options])]
  }
  function categories(index){
    const axes=available(index)
    if(!axes.length || state.groupBy) return
    const box=el('div','','mc-categories')
    const expand=button('Catégories de l’accueil',()=>{
      categoriesOpen=!categoriesOpen
      box.hidden=!categoriesOpen
      expand.setAttribute('aria-expanded',String(categoriesOpen))
    })
    box.hidden=!categoriesOpen
    expand.setAttribute('aria-expanded',String(categoriesOpen))
    controls.append(expand,box)
    for(const [i,key] of axes.entries()){
      const row=el('div','','actions')
      row.append(el('strong',axisLabel(key)))
      function action(label,fn,disabled=false){
        const item=button(label,fn)
        item.setAttribute('aria-label',label+' · '+axisLabel(key))
        item.disabled=disabled
        row.append(item)
      }
      function move(delta){
        const order=axes.slice()
        order.splice(i,1)
        order.splice(i+delta,0,key)
        apply({...state,order})
      }
      action('Monter',()=>move(-1),i===0)
      action('Descendre',()=>move(1),i===axes.length-1)
      for(const [field,on,off] of [['pinAxes','Épingler','Désépingler'],['collapseAxes','Réduire','Développer'],['hideAxes','Masquer','Afficher']])
        action(state[field]?.includes(key)?off:on,()=>apply({...state,[field]:toggle(state[field],key)}))
      box.append(row)
    }
  }
  function configure(index){
    controls.replaceChildren()
    const axes={}
    for(const [key,name] of Object.entries(index.axes)){
      const count=index.values(key).length
      if(count || [state.groupBy,state.subgroupBy].includes(key)) axes[key]=name+' · '+count
    }
    const change=key=>value=>apply({...state,[key]:value})
    select('Grouper par',{'':'Automatique',none:'Aucun',...axes},state.groupBy||'',groupBy=>apply({...state,groupBy,subgroupBy:''}))
    const choices=Object.fromEntries(Object.entries(presets).map(([id,[label]])=>[id,label]))
    select('Préréglage',{'':'Personnalisé',...choices},state.preset||'',key=>{
      apply({...preferences(),preset:key,...presets[key]?.[1]})
    })
    if(state.groupBy && state.groupBy!=='none'){
      const second={...axes}
      delete second[state.groupBy]
      select('Sous-grouper par',{'':'Aucun',...second},state.subgroupBy||'',change('subgroupBy'))
      if(state.subgroupBy) controls.append(button('Inverser les axes',()=>apply({...state,groupBy:state.subgroupBy,subgroupBy:state.groupBy})))
    }
    select('Trier les groupes',{count:'Nombre de médias',title:'Nom',recent:'Ajout récent'},state.sortGroups||'count',change('sortGroups'))
    select('Trier les médias',{title:'Titre',year:'Année',recent:'Ajout récent',episode:'Épisode',track:'Piste',resume:'Reprise'},state.sort||'title',change('sort'))
    select('Afficher comme',{rails:'Rangées',tiles:'Groupes',grid:'Grille',compact:'Liste compacte'},state.layout||'rails',change('layout'))
    const axis=select('Filtrer',{'':'Choisir un axe',...axes},'',showValues)
    const mode=select('Combiner',{filters:'Inclure · OU par axe, ET entre axes',require:'Exiger · ET sur le même axe',exclude:'Sauf'},'filters',()=>{})
    const value=select('Valeur',{},'',()=>{})
    function showValues(){
      value.replaceChildren(new Option('Non renseigné',''))
      for(const item of index.values(axis.value)) value.add(new Option(item,item))
    }
    controls.append(button('Ajouter le filtre',()=>{
      if(!axis.value) return
      const key=mode.value, map=state[key]||{}, values=map[axis.value]||[]
      apply({...state,[key]:{...map,[axis.value]:[...new Set([...values,value.value||null])]}})
    }))
    for(const key of ['filters','require','exclude']) for(const [axis,values] of Object.entries(state[key]||{})){
      for(const item of values) controls.append(button('× '+(key==='exclude'?'Sauf ':key==='require'?'Exiger ':'')+axisLabel(axis)+' · '+(item??'Non renseigné'),()=>{
        const map={...state[key],[axis]:values.filter(v=>v!==item)}
        if(!map[axis].length) delete map[axis]
        apply({...state,[key]:map})
      }))
    }
    categories(index)
    controls.append(button('Enregistrer cette vue',saveView),button('Réinitialiser',()=>apply({})))
  }
  function links(list,save,clear){
    const details=el('details'), index=createIndex([list],source,localAxes())
    details.append(el('summary','Retrouver aussi dans'))
    const field=el('select'), input=el('input')
    field.setAttribute('aria-label','Axe du groupe')
    input.setAttribute('aria-label','Nom du groupe')
    input.maxLength=80
    input.placeholder='Nom du groupe'
    const name=el('input'), suggestions=el('datalist')
    name.setAttribute('aria-label','Nouvel axe')
    name.placeholder='Ambiance, Projet…'
    name.maxLength=48
    suggestions.id='mc-group-values'
    input.setAttribute('list',suggestions.id)
    const all=cached?.index||index
    const personal=Object.keys({...all.axes,...index.axes}).filter(axis=>axis.startsWith('custom:'))
    function suggest(){
      const axis=field.value==='custom'?customAxis(name.value):field.value
      name.hidden=field.value!=='custom'
      name.setCustomValidity('')
      input.setCustomValidity('')
      suggestions.replaceChildren()
      if(axis) for(const item of all.values(axis).slice(0,200)) suggestions.append(new Option(item,item))
    }
    field.onchange=suggest
    name.oninput=suggest
    input.oninput=()=>input.setCustomValidity('')
    for(const axis of ['tag','universe','saga','collection','artist','genre','scene','theme','director','actor','country','studio','album','arc',...personal]){
      field.add(new Option(axisLabel(axis),axis))
      for(const value of index.values(axis)){
        const line=el('div','','actions')
        line.append(button(axisLabel(axis)+' · '+value,()=>{
          clear()
          apply({groupBy:axis,filters:{[axis]:[value]}})
        }),button('Retirer de ce groupe',()=>update(axis,value,true)))
        details.append(line)
      }
    }
    field.add(new Option('Créer un axe personnel…','custom'))
    suggest()
    function update(axis,value,remove){
      if(axis==='custom') axis=customAxis(name.value)
      if(!axis){
        name.setCustomValidity('Commencez par une lettre ou un chiffre. Utilisez des lettres, chiffres, espaces, apostrophes, tirets ou &.')
        name.reportValidity()
        return
      }
      value=value.normalize('NFC').trim().replace(/\s+/gu,' ')
      function reject(reason){
        input.setCustomValidity(reason)
        input.reportValidity()
      }
      if(!value || value.length>80 || /[\p{Cc}\p{Cf}]/u.test(value)) return reject('Saisissez un nom visible de 1 à 80 caractères.')
      function patch(row){
        const tags={...row.tags}, exclusions={...row.exclusions}
        const without=values=>[values??[]].flat().filter(item=>String(item).toLowerCase()!==value.toLowerCase())
        tags[axis]=without(tags[axis])
        exclusions[axis]=without(exclusions[axis])
        ;(remove?exclusions:tags)[axis].push(value)
        return {...row,tags,exclusions}
      }
      if(axis.startsWith('custom:')){
        const next=Object.assign(Object.create(null),localAxes())
        for(const row of list){
          const updated=patch(next[row.id]||{})
          if(Object.keys(updated.tags).length>64 || Math.max(updated.tags[axis].length,updated.exclusions[axis].length)>128)
            return reject('Limite atteinte pour cette fiche (64 axes et 128 valeurs par axe).')
          next[row.id]=updated
        }
        return saveAxes(next,list)
      }
      return save(list.map(patch),list)
    }
    details.append(el('small','Les axes personnels restent dans ce profil sur cet appareil.'),field,name,input,suggestions,button('Ajouter au groupe',()=>update(field.value,input.value.trim(),false)))
    return details
  }
  let landing=createIndex([],source,localAxes())
  function draw(lists,body,cards,auto){
    if(!cached || cached.lists!==lists) cached={lists,index:lists instanceof Map?landing:createIndex(lists,source,localAxes())}
    const {index}=cached
    if(open) configure(index)
    if(trail.length) body.append(button('← Vue précédente',back))
    if(auto && !state.groupBy && !selected){
      const links=el('div','','actions mc-discover')
      for(const [key,name] of Object.entries({universe:'Univers',saga:'Sagas',anime:'Animés',genre:'Genres',director:'Réalisation',country:'Pays',actor:'Distribution',studio:'Studios',resolution:'Qualités'})){
        if(axisLabel(key) && index.values(key).length && !state.hideAxes?.includes(key))
          links.append(button(name,()=>visit(key==='anime'?{groupBy:'series',filters:{anime:['Oui']},sort:'episode'}:{groupBy:key})))
      }
      if(!state.hideAxes?.includes('genre')){
        for(const [type,label] of [['film','Films'],['series','Séries']]){
          if(index.hasFacet('genre',type)) links.append(button(label+' par genre',()=>
            visit({groupBy:'genre',filters:{type:[label]}})))
        }
      }
      if(links.childElementCount) body.append(links)
    }
    const axes=available(index).filter(axis=>!state.hideAxes?.includes(axis))
    const priority=axis=>Number(!!state.pinAxes?.includes(axis))
    axes.sort((a,b)=>priority(b)-priority(a))
    const axisOf=new Map()
    const settings={sortGroups:'count',missing:!!state.groupBy,...state}
    let groups=state.groupBy ? index.view(settings) :
      axes.flatMap(groupBy=>{
        const landingPage=index===landing && !Object.keys(state).length
        const entries=landingPage && cached.axes?.get(groupBy) || index.view({...settings,groupBy})
        if(landingPage) (cached.axes??=new Map()).set(groupBy,entries)
        for(const entry of entries) axisOf.set(entry,groupBy)
        return entries
      })
    const pinned=state.pinned||[], hidden=state.hidden||[]
    if(!state.groupBy){
      groups=groups.filter(g=>!hidden.includes(g.id) && (axisOf.get(g)!=='genre' || g.manual || g.lists.length>1 || pinned.includes(g.id))).sort((a,b)=>Number(pinned.includes(b.id))-Number(pinned.includes(a.id))||
        (settings.sortGroups==='count'?b.lists.length-a.lists.length:0))
    }
    const active=state.sort || state.groupBy || Object.keys(state.filters||{}).length || Object.keys(state.exclude||{}).length || Object.keys(state.require||{}).length || state.layout==='grid' || state.layout==='compact'
    const current=groups.find(g=>g.id===selected)
    summary.textContent='Organiser'+(state.groupBy?' · '+(axisLabel(state.groupBy)||'Aucun'):'')+(groups.length?' · '+groups.length+(groups.length===1?' groupe':' groupes'):'')
    body.classList.toggle('mc-compact',state.layout==='compact')
    function actions(group){
      const row=el('div','','actions')
      const items=queue(group.lists)
      if(items.length) row.append(button('Tout lire · '+items.length,()=>play(items)),button('Ajouter à la file',()=>enqueue(items)))
      body.append(row)
    }
    function show(group){
      const visit=()=>{selected=group.id;refresh()}
      if(state.layout==='tiles' || state.collapseAxes?.includes(axisOf.get(group))) body.append(button(group.label+' · '+group.lists.length,visit,'mc-tile'))
      else{
        cards(group.label,group.lists,true,group.lists.length,false,visit,group.id)
        const tools=el('div','','actions')
        tools.append(button('Tout voir · '+group.label,visit))
        if(!state.groupBy && panel.open) tools.append(button(pinned.includes(group.id)?'Désépingler':'Épingler',()=>apply({...state,pinned:pinned.includes(group.id)?pinned.filter(id=>id!==group.id):[group.id,...pinned]})),
          button('Masquer la rangée',()=>apply({...state,hidden:[...hidden,group.id]})))
        if(panel.open) body.append(tools)
      }
    }
    if(current){
      body.append(button('← Tous les groupes',()=>{selected='';refresh()}))
      actions(current)
      if(current.children?.length){
        for(const child of current.children.slice(0,limit)){
          const openChild=()=>visit({...state,groupBy:'none',subgroupBy:'',filters:{...state.filters,[state.groupBy]:[current.value],[state.subgroupBy]:[child.value]}})
          cards(child.label,child.lists,true,child.lists.length,false,openChild,child.id)
          body.append(button('Tout voir · '+child.label,openChild))
          actions(child)
        }
        if(current.children.length>limit) body.append(button('Autres sous-groupes',()=>{limit+=6;refresh()}))
      }else cards(current.label,current.lists,false,current.lists.length,false,null,current.id)
      return current.lists
    }
    if((active && !state.groupBy) || state.groupBy==='none' || ['grid','compact'].includes(state.layout)){
      const all=index.view({...settings,groupBy:'none',subgroupBy:''})[0]
      if(all){actions(all);cards('Tous les médias',all.lists,false)}
      else body.append(el('p','Aucun résultat pour cette vue.'))
      return all?.lists||[]
    }
    if(!active && !auto) return false
    if(state.groupBy && !trail.length) body.append(button('← Accueil de la rubrique',()=>apply(preferences())))
    if(groups.length){
      for(const group of groups.slice(0,limit)) show(group)
      if(groups.length>limit) body.append(button('Autres groupes · '+(groups.length-limit),()=>{limit+=6;refresh()}))
    }else if(active) body.append(el('p','Aucun résultat pour cette vue.'))
    return active?index.view({...settings,groupBy:'none',subgroupBy:''})[0]?.lists||[]:false
  }
  return {panel,draw,links,apply,
    update(row,key){landing.update(row,key);cached=null},
    remove(id){landing.remove(id);cached=null},
    rebuild(lists){landing=createIndex(lists,source,localAxes());cached=null},
    get selected(){return selected},get state(){return state},reset(){trail=[];state={};selected='';cached=null;limit=firstPage()},invalidate(){cached=null}}
}
