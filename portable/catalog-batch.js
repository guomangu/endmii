import {eligibleSource} from './catalog-plan.js'
import {queryTitle,scopedProvider,creditUrl} from './catalog-online.js'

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
