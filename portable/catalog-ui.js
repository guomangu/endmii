import {linkWork,separate,canLink,memberships,setEdition,unlinkWork} from './catalog-relations.js'
import {artworkView} from './catalog-art.js'
import {compareRows} from './catalog-engine.js'
import {createJob} from './catalog-job.js'
import {onlinePanel,clearOnline,creditUrl} from './catalog-online.js'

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
const types={film:'Films',series:'Séries',music:'Musique',podcast:'Podcasts',audiobook:'Livres audio',unknown:'Non identifiés',bonus:'Bonus'}
const audio=type=>['music','podcast','audiobook'].includes(type)
const title=r=>audio(r.type) && r.album || r.title || r.name
const review=r=>r.review || r.conflicts?.length || r.type==='unknown'
const key=r=>r.group || r.id
export function mount(session,actions){
  const home=document.getElementById('catalog-home'), bar=document.getElementById('catalog-progress')
  let rows=[], progress={}, closed=false, reduced=false, page=0, tab='Accueil', detail, timer, lastCard
  const art=artworkView(session)
  let removed=[], rules=[]
  let excluded=new Set(), undo=[], queue=[], online=false, pendingSave=false
  const queueSet=new Set()
  function enqueue(list){
    for(const row of list) if(source(row) && !queueSet.has(row.id)) queueSet.add(row.id)
    queue=[...queueSet]
    render()
  }
  function queuePanel(){
    const byId=new Map(rows.map(row=>[row.id,row]))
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
  const job=createJob(session,{onError:actions.report,onChange:data=>{
    if(closed) return
    rows=data.rows
    removed=data.removed||[]
    rules=(data.state?.folderRules||[]).filter(rule=>rule.parent && session.hasEntry(rule.parent))
    progress=data.progress
    excluded=new Set(data.state?.excludedFolders||[])
    undo=(data.state?.undo||[]).filter(op=>op.before.every(allowed))
    online=data.state?.onlineMode
    status()
    if(progress.status==='running'){
      timer??=setTimeout(()=>{timer=null;if(!detail) render()},350)
    }else render()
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
    const line=el('div','','actions')
    const summary=el('strong',({running:'Analyse en cours',paused:'Analyse suspendue',done:'Analyse terminée'}[status]||'Médias')+
      ' · '+(processed||0)+(total!=null && !partial?' / '+total:'')+' fichiers examinés'+(partial?' · Couverture partielle':''))
    summary.setAttribute('role','status')
    if(progress.error) summary.append(' · '+progress.error)
    line.append(summary,button(reduced?'Développer':'Réduire',()=>{reduced=!reduced;refreshStatus()}))
    if(!reduced){
      if(status==='running') line.append(button('Suspendre',()=>job.pause()))
      if(status==='paused') line.append(button('Reprendre',()=>job.resume()))
      if(['running','paused'].includes(status)) line.append(button('Annuler',()=>job.cancel()))
      else line.append(button('Fermer',()=>{bar.hidden=true}))
      if(home.hidden) line.append(button('Voir dans Médias',actions.show))
    }
    if(!reduced && progress.counts){
      const c=progress.counts
      line.append(el('small',c.classified+' classés · '+c.review+' à vérifier · '+c.unknown+' inconnus · '+c.auxiliary+' annexes · '+c.ignored+' écartés · '+c.errors+' erreurs'))
    }
    if(!online && !reduced && status==='done') line.append(el('small','Sur cet appareil · Aucune recherche externe automatique. Options en ligne dans Médias.'))
    bar.replaceChildren(line)
  }
  const refreshStatus=status
  const search=el('input'), nav=el('div','','actions'), body=el('div')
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
  const facets={}
  for(const [id,label] of Object.entries({folder:'Dossier',genre:'Genre',language:'Langue',edition:'Édition',hint:'Indication du nom'})){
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
  }
  criteria.append(button('Effacer les filtres',()=>{resetFilters();change(tab)}))
  home.replaceChildren(el('h2','Médiathèque'),search,filter,advanced,nav,body)
  function change(name){
    tab=name;detail=null;page=0;render()
  }
  function current(list){
    const index=new Map([...rows,...removed].map(row=>[row.id,row]))
    return list.every(row=>allowed(row) && JSON.stringify(row)===JSON.stringify(index.get(row.id)))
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
      info.append(el('p',item.summary||''),credit(item),
        button('Retirer la biographie',()=>forget(entries,'artistEditorial')))
      art.show(info,subject)
    }
    if(online!==false && !entries.some(privateFolder)) onlinePanel(panel,name,session.signal,
      bio=>save(entries.map(row=>({...row,artistEditorial:bio,manual:true})),entries),
      'artist',art.forRow(subject),item)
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
        const card=button('',()=>{detail=key(row);render()},'mc-card')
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
  function describe(list){
    const first=list[0], item=first.editorial, group=el('div','','mc-feature')
    const poster=el('div'), details=el('div')
    group.append(poster,details)
    body.append(group)
    if(creditUrl(first.editorial)) poster.className='mc-cover'
    art.show(poster,first)
    const episodes=new Set()
    let seconds=0, measured=0
    for(const row of list){
      for(const n of row.episodes||[]) episodes.add(row.season+'-'+n)
      const duration=source(row)?.media?.duration
      if(duration>0){seconds+=duration;measured++}
    }
    const facts=[types[first.type],first.year,first.edition,first.compilation?'Compilation':'',
      episodes.size?episodes.size+' épisode(s) disponibles ici':'',
      measured?Math.round(seconds/60)+' min mesurées sur '+measured+' source(s)':'']
    details.append(el('p',facts.filter(Boolean).join(' · ')))
    if(first.author) details.append(el('p','Auteur · '+first.author))
    if(first.narrator) details.append(el('p','Narration · '+first.narrator))
    if(first.composer) details.append(el('p','Composition · '+first.composer))
    const links=el('div','','actions')
    if(first.artist && first.type==='music') links.append(button(first.artist,()=>showArtist(first.artist)))
    for(const name of new Set([first.collection,first.saga,item?.saga])) if(name) links.append(button(name,()=>related(name)))
    details.append(links)
    if(!creditUrl(item)) return
    const values=[item.name,item.language,item.country,item.dates,...(item.genres||[])].filter(Boolean)
    details.append(el('p',values.join(' · ')),el('p',item.summary||''),credit(item))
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
  function associate(list,item){
    return save(list.map(row=>{
      const editorial={...item}
      if(item.episodes) editorial.episodes=item.episodes.filter(e=>
        e.season===row.season && row.episodes?.includes(e.number))
      return {...row,manual:true,editorial}
    }),list)
  }
  function showDetail(list){
    list.sort(compareRows)
    const first=list[0]
    const back=button('← Retour',()=>{
      detail=null;render()
      body.querySelectorAll('.mc-card')[lastCard]?.focus()
    })
    body.append(back,el('h3',title(first)))
    describe(list)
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
    tools.append(button('Ajouter à la file',()=>enqueue(list)),
      button('Actualiser',()=>job.start(list.map(r=>r.id))),
      button('Réidentifier',()=>reidentify(list)))
    if(session.access==='owner') tools.append(button('Ajouter à une liste',()=>playlist(list)))
    body.append(tools)
    const query=first.type==='music'?first.album:first.title
    if(['music','series','film'].includes(first.type) && !review(first) && query){
      const panel=el('div')
      body.append(panel)
      if(online===false) panel.append(el('p','Mode local activé. Modifiez le choix « Sur cet appareil » pour proposer une recherche.'))
      else if(list.some(privateFolder)) panel.append(el('p','Recherche en ligne désactivée pour ce dossier.'))
      else onlinePanel(panel,query,session.signal,item=>associate(list,item),first.type,
        art.forRow(first),first.editorial)
    }
    const groups=new Map()
    for(const row of list){
      const label=row.season!=null?'Saison '+row.season:row.disc!=null?(row.type==='audiobook'?'Partie ':'Disque ')+row.disc:row.edition||'Versions'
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
    const details=[row.arc,row.part?'Partie '+row.part:'',row.absolute!=null?'Numéro absolu '+row.absolute:''].filter(Boolean)
    if(details.length) panel.append(el('p',details.join(' · ')))
    if(row.evidence?.length){
      const notes=el('details')
      notes.append(el('summary','Indices de classement'+(row.score!=null?' · '+row.score+' concordants':'')))
      for(const reason of row.evidence.slice(0,20)) notes.append(el('p',reason))
      panel.append(notes)
    }
    if(row.indications?.length) panel.append(el('p','Indiqué dans le nom · '+row.indications.map(i=>i.value).join(' · ')))
    for(const episode of row.editorial?.episodes||[]) panel.append(el('p',[episode.title,episode.date].filter(Boolean).join(' · ')))
    if(row.edition || row.date) panel.append(el('small',[row.edition,row.date].filter(Boolean).join(' · ')))
    const controls=el('div','','actions')
    controls.append(button('Dans la file',()=>enqueue([row])),button('Lire',()=>play([row]),'primary'),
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
  function render(){
    art.clear()
    if(closed || home.hidden) return
    nav.replaceChildren()
    for(const name of ['Accueil','Films','Séries','Musique','Artistes','Bibliothèque','À identifier']){
      const item=button(name,()=>change(name))
      item.setAttribute('aria-pressed',String(tab===name))
      nav.append(item)
    }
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
    const consent=el('details'), switches=el('div','','actions')
    consent.append(el('summary',online?'Fiches et illustrations en ligne':'Sur cet appareil'),
      el('p','Analyse sur cet appareil. En ligne, les recherches restent individuelles et soumises à confirmation. Les illustrations autorisées peuvent contacter leur hébergeur et révéler votre adresse IP. Le retrait ne rappelle pas les données déjà envoyées.'))
    for(const mode of [false,true]){
      const option=button(mode?'Proposer les recherches en ligne':'Sur cet appareil uniquement',async()=>{
        clearOnline()
        art.clear()
        online=false
        await job.save([],{onlineMode:mode})
      })
      option.setAttribute('aria-pressed',String(online===mode))
      switches.append(option)
    }
    consent.append(switches)
    nav.append(consent)
    if(session.access==='owner') nav.append(button('Synchroniser',async()=>{
      await job.sync()
      if(!closed) nav.append(el('small','Synchronisation terminée'))
    }))
    clearOnline()
    body.replaceChildren()
    const groups=new Map(), term=strip(search.value.trim())
    for(const r of rows){
      if(!source(r)) continue
      const id=key(r)
      if(!groups.has(id)) groups.set(id,[])
      groups.get(id).push(r)
    }
    if(detail && groups.has(detail)){
      const primary=groups.get(detail)
      showDetail(primary)
      // Secondary editions remain distinct from the main group for bulk changes.
      const linked=rows.filter(row=>row.type===primary[0].type && key(row)!==detail && source(row) &&
        row.relations?.length && memberships(row).some(rel=>rel.group===detail))
      if(linked.length){
        const panel=el('details')
        panel.append(el('summary','Autres éditions liées · '+linked.length))
        let offset=0
        const more=button('Voir plus de versions',append)
        function append(){
          more.remove()
          for(const row of linked.slice(offset,offset+30)){
            const link=memberships(row).find(rel=>rel.group===detail)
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
      body.append(el('p','Votre médiathèque est vide. Choisissez un dossier dans Fichiers et sélectionnez Récupérer les métadonnées.'),button('Choisir un dossier',actions.files,'primary'))
      return
    }
    const terms=Object.entries(facets).map(([id,input])=>[id,strip(input.value.trim())]).filter(([,term])=>term)
    function accepts(row){
      const file=source(row)
      for(const [id,term] of terms){
        const value=id==='folder'?actions.index()?.get(file.parent)?.name:
          id==='genre'?row.editorial?.genres?.join(' '):
          id==='language'?row.editorial?.language:
          id==='hint'?row.indications?.map(x=>x.value).join(' '):row.edition
        if(!strip(value).includes(term)) return false
      }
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
    const lists=[...groups.values()].filter(list=>list.some(r=>accepts(r) && (!term ||
      matchesText(strip([r.title,r.artist,r.album,r.year,r.name,r.arc,r.part,r.absolute,r.date,r.aliases?.join(' '),r.saga,r.collection,r.author,r.edition,r.narrator,r.composer,r.editorial?.saga,r.editorial?.genres?.join(' '),r.editorial?.language,r.editorial?.cast?.map(p=>p.name).join(' '),r.editorial?.name,r.indications?.map(i=>i.value).join(' ')].join(' ')),term))))
    for(const list of lists) list.sort(compareRows)
    lists.sort((a,b)=>compareRows(a[0],b[0]))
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
    const matches=(list,label)=>label==='Bibliothèque' || (label==='À identifier'?list.some(review):types[list[0].type]===label)
    function cards(label,items,rail){
      if(!items.length) return
      const heading=el('div','','actions'), line=el('div','',rail?'mc-rail':'mc-grid')
      heading.append(el('h3',label+' · '+items.length))
      if(rail && items.length>2){
        heading.append(button('←',()=>line.scrollBy(-line.clientWidth,0)),button('→',()=>line.scrollBy(line.clientWidth,0)))
        if(items.length>12) heading.append(button('Tout voir',()=>change(label)))
      }
      const start=rail?0:page*24
      for(const list of items.slice(start,start+(rail?12:24))){
        const row=list[0]
        const card=button('',()=>{
          lastCard=[...body.querySelectorAll('.mc-card')].indexOf(card)
          detail=key(row);render()
          body.querySelector('button')?.focus()
        },'mc-card')
        card.dataset.type=row.type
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
        card.append(el('b',title(row)),el('small',[episode,row.year,row.artist,list.length>1?list.length+' fichiers':types[row.type]].filter(Boolean).join(' · ')))
        line.append(card)
        art.show(card.querySelector('b'),row)
      }
      body.append(heading,line)
      if(!rail && page) body.append(button('Précédent',()=>{page--;render()}))
      if(!rail && start+24<items.length) body.append(button('Suivant',()=>{page++;render()}))
    }
    const resume=()=>lists.flatMap(list=>list.filter(r=>source(r).resume>0).map(r=>[r]))
    function following(){
      const result=[]
      for(const list of lists){
        if(list[0].type!=='series') continue
        const seen=list.filter(r=>r.watched && !review(r) && r.season>0 && r.episodes?.length).at(-1)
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
      for(const category of ['Podcasts','Livres audio','Bonus','Favoris']) if(lists.some(list=>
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
    if(tab==='Accueil'){
      cards('Reprendre',resume(),true)
      cards('À suivre',following(),true)
      if(lists.length>2) cards('Ajouts récents',recent(),true)
      cards('Favoris',favorites(),true)
      for(const label of ['Films','Séries','Musique','Podcasts','Livres audio','Bonus','À identifier']) cards(label,lists.filter(list=>matches(list,label)),true)
    }else cards(tab,tab==='Reprendre'?resume():tab==='Favoris'?favorites():tab==='À suivre'?following():tab==='Ajouts récents'?recent():lists.filter(list=>matches(list,tab)),false)
    if(!body.childElementCount) body.append(el('p','Aucun résultat dans cette rubrique.'))
  }
  return {
    load:()=>job.load(),
    start:roots=>job.start(roots),
    refresh(){art.clear();clearOnline();if(home.hidden) body.replaceChildren();else render()},
    close(){closed=true;clearTimeout(timer);art.clear();clearOnline();job.close();rows=[];removed=[];rules=[];undo=[];queue=[];queueSet.clear()}
  }
}
