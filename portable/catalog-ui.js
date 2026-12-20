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
const types={film:'Films',series:'Séries',music:'Musique',unknown:'Non identifiés',bonus:'Bonus'}
const title=r=>r.type==='music' && r.album || r.title || r.name
const review=r=>r.review || r.conflicts?.length || r.type==='unknown'
const key=r=>r.group || r.id
export function mount(session,actions){
  const home=document.getElementById('catalog-home'), bar=document.getElementById('catalog-progress')
  let rows=[], progress={}, closed=false, reduced=false, page=0, tab='Accueil', detail, undo, timer, lastCard
  let excluded=new Set()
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
    progress=data.progress
    excluded=new Set(data.state?.excludedFolders||[])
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
  home.replaceChildren(el('h2','Médiathèque'),search,filter,nav,body)
  function change(name){
    tab=name;detail=null;page=0;render()
  }
  async function save(next,previous){
    if(!next.every(allowed)) return
    await job.save(next,{})
    undo=previous
    if(!closed){detail=null;render()}
  }
  function edit(list,suggestion){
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
    add('album','Album',first.album)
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
    const preview=el('p'), confirm=el('button','Prévisualiser','primary')
    form.append(preview,confirm,button('Annuler',render))
    let pending
    form.oninput=()=>{pending=null;preview.textContent='';confirm.textContent='Prévisualiser'}
    form.onsubmit=async event=>{
      event.preventDefault()
      if(pending){
        confirm.disabled=true
        try{await save(pending,list)}catch{confirm.disabled=false;actions.report()}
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
      const regroup=list.length>1 || patch.type || patch.album!==undefined || (patch.title && chosenType!=='music')
      if(list.length>1){
        patch.type=chosenType
        if(chosenType!=='music') patch.title=chosenTitle
        else patch.album=fields.album.value.trim()||chosenTitle
      }
      const match=suggestion && chosenTitle===suggestion.title && rows.find(r=>source(r) && r.type==='series' &&
        !review(r) && !r.manual && r.parent===first.parent && r.title===chosenTitle && r.season===Number(fields.season.value))
      const group=match?match.group:regroup?JSON.stringify(['manual',chosenType,crypto.randomUUID()]):first.group
      pending=list.map(r=>{
        const next={...r,...patch,group,manual:true,review:false,reason:'Choisi par vous',conflicts:[]}
        if(list.length>1 && chosenType==='music') next.title=r.title
        if(next.type!==r.type || next.title!==r.title || next.album!==r.album) delete next.editorial
        return next
      })
      preview.textContent=list.length+' source(s) → '+types[chosenType]+' · '+chosenTitle+' · Classement verrouillé. Les originaux restent inchangés.'
      confirm.textContent='Valider le classement'
    }
    clearOnline()
    body.replaceChildren(el('h3','Corriger le classement'),form)
    type.focus()
  }
  function showDetail(list){
    list.sort(compareRows)
    const first=list[0]
    const back=button('← Retour',()=>{
      detail=null;render()
      body.querySelectorAll('.mc-card')[lastCard]?.focus()
    })
    body.append(back,el('h3',title(first)))
    const tools=el('div','','actions')
    if(first.type==='music'){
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
    tools.append(button('Actualiser',()=>job.start(list.map(r=>r.id))))
    body.append(tools)
    const query=first.type==='music'?first.album:first.title
    if(['music','series','film'].includes(first.type) && !review(first) && query){
      const panel=el('div')
      body.append(panel)
      if(creditUrl(first.editorial)){
        const credit=el('a',first.editorial.provider==='Wikidata'?'Wikidata · CC0':'TVmaze · CC BY-SA')
        credit.href=creditUrl(first.editorial)
        credit.target='_blank'
        credit.rel='noopener noreferrer'
        body.append(el('p',first.editorial.summary||''),credit)
      }
      if(list.some(privateFolder)) panel.append(el('p','Recherche en ligne désactivée pour ce dossier.'))
      else onlinePanel(panel,query,session.signal,item=>save(list.map(row=>({...row,manual:true,editorial:item})),list),first.type)
    }
    const groups=new Map()
    for(const row of list){
      const label=row.season!=null?'Saison '+row.season:row.disc!=null?'Disque '+row.disc:'Versions'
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
    if(row.indications?.length) panel.append(el('p','Indiqué dans le nom · '+row.indications.map(i=>i.value).join(' · ')))
    const controls=el('div','','actions')
    controls.append(button('Lire',()=>play([row]),'primary'),
      button('Afficher dans Fichiers',()=>{if(source(row)) actions.reveal(file)}),
      button('Corriger l’identification',()=>edit([row])),
      button('Isoler cette version',()=>save([{...row,manual:true,group:row.id,reason:'Séparation manuelle'}],[row])),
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
    if(row.suggestion && !row.manual) controls.append(button('Examiner la suggestion · '+row.suggestion.title,()=>edit([row],row.suggestion)))
    if(file.resume>0) panel.append(el('p','Reprise à '+Math.floor(file.resume/60)+' min '+Math.floor(file.resume%60)+' s'))
    if(row.type==='series' && row.season>0 && row.episodes?.length && !review(row)){
      controls.append(button(row.watched?'Marquer à revoir':'Marquer comme vu',()=>save([{...row,watched:!row.watched}],[row])))
    }
    if(row.artist) controls.append(button(row.artist,()=>{search.value=row.artist;change('Musique')}))
    if(row.conflicts?.length){
      controls.append(el('strong','Conflit de classement'))
      for(const candidate of [row,...row.conflicts]) controls.append(button('Conserver '+title(candidate)+' · '+(candidate.season??''),()=>save([{...candidate,id:row.id,conflicts:[],manual:true}],[row])))
    }
    panel.append(controls)
    return panel
  }
  function render(){
    if(closed || home.hidden) return
    nav.replaceChildren()
    for(const name of ['Accueil','Films','Séries','Musique','Artistes','Bibliothèque','À identifier']){
      const item=button(name,()=>change(name))
      item.setAttribute('aria-pressed',String(tab===name))
      nav.append(item)
    }
    if(undo?.every(allowed)) nav.append(button('Annuler la modification',()=>save(undo,null)))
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
    if(detail && groups.has(detail)) return showDetail(groups.get(detail))
    detail=null
    if(!groups.size){
      body.append(el('p','Votre médiathèque est vide. Choisissez un dossier dans Fichiers et sélectionnez Récupérer les métadonnées.'),button('Choisir un dossier',actions.files,'primary'))
      return
    }
    function accepts(row){
      const file=source(row)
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
      matchesText(strip([r.title,r.artist,r.album,r.year,r.name,r.editorial?.name,r.indications?.map(i=>i.value).join(' ')].join(' ')),term))))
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
        const item=button(name,()=>{search.value=name;change('Musique')})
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
    if(tab==='Bibliothèque' || tab==='À identifier'){
      const selection=new Set()
      const editSelected=button('Corriger la sélection',()=>edit([...selection]))
      editSelected.disabled=true
      const picker=el('details')
      picker.append(el('summary','Sélectionner plusieurs fichiers'),editSelected)
      const candidates=lists.filter(list=>matches(list,tab)).slice(page*24,page*24+24)
      let offset=0
      const items=candidates.flat()
      function more(){
        for(const row of items.slice(offset,offset+50)){
          const label=el('label',row.name)
          const input=el('input')
          input.type='checkbox'
          input.onchange=()=>{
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
      cards('Ajouts récents',recent(),true)
      cards('Favoris',favorites(),true)
      for(const label of ['Films','Séries','Musique','Bonus','À identifier']) cards(label,lists.filter(list=>matches(list,label)),true)
    }else cards(tab,tab==='Reprendre'?resume():tab==='Favoris'?favorites():tab==='À suivre'?following():tab==='Ajouts récents'?recent():lists.filter(list=>matches(list,tab)),false)
    if(!body.childElementCount) body.append(el('p','Aucun résultat dans cette rubrique.'))
  }
  return {
    load:()=>job.load(),
    start:roots=>job.start(roots),
    refresh(){clearOnline();if(home.hidden) body.replaceChildren();else render()},
    close(){closed=true;clearTimeout(timer);clearOnline();job.close();rows=[];undo=null}
  }
}
