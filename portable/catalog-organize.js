import {AXES,createIndex,queue} from './catalog-views.js'

// Keep references to authorized rows only until the next catalog invalidation.
export function organizer({el,button,source,refresh,play,enqueue,saveView}){
  let state={}, selected='', limit=6, cached, open=false
  const panel=el('details','','mc-organize')
  const summary=el('summary','Organiser'), controls=el('div','','mc-organizer')
  panel.append(summary,controls)
  panel.ontoggle=()=>{
    if(panel.open){open=true;refresh()}else open=false
  }
  function apply(patch){
    state=patch
    selected=''
    limit=6
    refresh()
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
  function configure(index){
    controls.replaceChildren()
    const axes={}
    for(const [key,name] of Object.entries(AXES)){
      const count=index.values(key).length
      if(count || [state.groupBy,state.subgroupBy].includes(key)) axes[key]=name+' · '+count
    }
    const change=key=>value=>apply({...state,[key]:value})
    select('Grouper par',{'':'Automatique',none:'Aucun',...axes},state.groupBy||'',groupBy=>apply({...state,groupBy,subgroupBy:''}))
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
    const mode=select('Combiner',{filters:'Inclure · OU par axe, ET entre axes',exclude:'Sauf'},'filters',()=>{})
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
    for(const key of ['filters','exclude']) for(const [axis,values] of Object.entries(state[key]||{})){
      for(const item of values) controls.append(button('× '+(key==='exclude'?'Sauf ':'')+AXES[axis]+' · '+(item??'Non renseigné'),()=>{
        const map={...state[key],[axis]:values.filter(v=>v!==item)}
        if(!map[axis].length) delete map[axis]
        apply({...state,[key]:map})
      }))
    }
    controls.append(button('Enregistrer cette vue',saveView),button('Réinitialiser',()=>apply({})))
  }
  function links(list,save,clear){
    const details=el('details'), index=createIndex([list],source)
    details.append(el('summary','Retrouver aussi dans'))
    const field=el('select'), input=el('input')
    field.setAttribute('aria-label','Axe du groupe')
    input.setAttribute('aria-label','Nom du groupe')
    input.maxLength=80
    input.placeholder='Nom du groupe'
    for(const axis of ['tag','universe','saga','collection','artist','genre','scene','theme','director','actor','country','studio','album','arc']){
      field.add(new Option(AXES[axis],axis))
      for(const value of index.values(axis)){
        const line=el('div','','actions')
        line.append(button(AXES[axis]+' · '+value,()=>{
          clear()
          apply({groupBy:axis,filters:{[axis]:[value]}})
        }),button('Retirer de ce groupe',()=>update(axis,value,true)))
        details.append(line)
      }
    }
    function update(axis,value,remove){
      if(!value) return
      const next=list.map(row=>{
        const tags={...row.tags}, exclusions={...row.exclusions}
        const without=values=>[values??[]].flat().filter(item=>String(item).toLowerCase()!==value.toLowerCase())
        tags[axis]=without(tags[axis])
        exclusions[axis]=without(exclusions[axis])
        ;(remove?exclusions:tags)[axis].push(value)
        return {...row,tags,exclusions}
      })
      return save(next,list)
    }
    details.append(field,input,button('Ajouter au groupe',()=>update(field.value,input.value.trim(),false)))
    return details
  }
  function draw(lists,body,cards,auto){
    if(!lists){
      body.append(button('Explorer les groupes',()=>{panel.open=true}))
      return false
    }
    if(!cached || cached.lists!==lists) cached={lists,index:createIndex(lists instanceof Map?lists.values():lists,source)}
    const {index}=cached
    if(open) configure(index)
    if(auto && !Object.keys(state).length){
      const links=el('div','','actions')
      for(const [key,name] of Object.entries({universe:'Univers',saga:'Sagas',genre:'Genres',director:'Réalisation',country:'Pays',actor:'Distribution',studio:'Studios'})){
        if(index.values(key).length) links.append(button(name,()=>apply({groupBy:key})))
      }
      if(links.childElementCount) body.append(links)
    }
    const axes=['universe','saga','collection','genre','scene','artist','album','director','actor','country','studio','tag']
    const settings={sortGroups:'count',missing:!!state.groupBy,...state}
    let groups=state.groupBy ? index.view(settings) :
      axes.filter(axis=>AXES[axis] && index.values(axis).length).flatMap(groupBy=>index.view({...settings,groupBy}))
    const pinned=state.pinned||[], hidden=state.hidden||[]
    if(!state.groupBy){
      groups=groups.filter(g=>!hidden.includes(g.id)).sort((a,b)=>Number(pinned.includes(b.id))-Number(pinned.includes(a.id)))
    }
    const active=state.sort || state.groupBy || Object.keys(state.filters||{}).length || Object.keys(state.exclude||{}).length || state.layout==='grid' || state.layout==='compact'
    const current=groups.find(g=>g.id===selected)
    summary.textContent='Organiser'+(state.groupBy?' · '+(AXES[state.groupBy]||'Aucun'):'')+' · '+groups.length+' groupes'
    body.classList.toggle('mc-compact',state.layout==='compact')
    function actions(group){
      const row=el('div','','actions')
      const items=queue(group.lists)
      if(items.length) row.append(button('Tout lire · '+items.length,()=>play(items)),button('Ajouter à la file',()=>enqueue(items)))
      body.append(row)
    }
    function show(group){
      const visit=()=>{selected=group.id;refresh()}
      if(state.layout==='tiles') body.append(button(group.label+' · '+group.lists.length,visit,'mc-tile'))
      else{
        cards(group.label,group.lists,true,group.lists.length,false,visit)
        const tools=el('div','','actions')
        tools.append(button('Tout voir · '+group.label,visit))
        if(!state.groupBy) tools.append(button(pinned.includes(group.id)?'Désépingler':'Épingler',()=>apply({...state,pinned:pinned.includes(group.id)?pinned.filter(id=>id!==group.id):[group.id,...pinned]})),
          button('Masquer la rangée',()=>apply({...state,hidden:[...hidden,group.id]})))
        body.append(tools)
      }
    }
    if(current){
      body.append(button('← Tous les groupes',()=>{selected='';refresh()}))
      actions(current)
      if(current.children?.length){
        for(const child of current.children.slice(0,limit)){
          const visit=()=>apply({...state,groupBy:'none',subgroupBy:'',filters:{...state.filters,[state.groupBy]:[current.value],[state.subgroupBy]:[child.value]}})
          cards(child.label,child.lists,true,child.lists.length,false,visit)
          body.append(button('Tout voir · '+child.label,visit))
          actions(child)
        }
        if(current.children.length>limit) body.append(button('Autres sous-groupes',()=>{limit+=6;refresh()}))
      }else cards(current.label,current.lists,false)
      return current.lists
    }
    if((active && !state.groupBy) || state.groupBy==='none' || ['grid','compact'].includes(state.layout)){
      const all=index.view({...settings,groupBy:'none',subgroupBy:''})[0]
      if(all){actions(all);cards('Tous les médias',all.lists,false)}
      else body.append(el('p','Aucun résultat pour cette vue.'))
      return all?.lists||[]
    }
    if(!active && !auto) return false
    if(state.groupBy) body.append(button('← Accueil de la rubrique',()=>apply({})))
    if(groups.length){
      for(const group of groups.slice(0,limit)) show(group)
      if(groups.length>limit) body.append(button('Autres groupes · '+(groups.length-limit),()=>{limit+=6;refresh()}))
    }else if(active) body.append(el('p','Aucun résultat pour cette vue.'))
    return active?index.view({...settings,groupBy:'none',subgroupBy:''})[0]?.lists||[]:false
  }
  return {panel,draw,links,apply,get selected(){return selected},get state(){return state},reset(){state={};selected='';cached=null;limit=6},invalidate(){cached=null}}
}
