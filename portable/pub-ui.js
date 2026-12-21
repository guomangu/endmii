import {destination} from './pub-destination.js'
import {publish,openPublication,publicationOrigin,publicationProtected,revokePublication} from './publication.js'
import {PERMANENT} from './links.js'

const part=4194304
function requireValue(ok){if(!ok) throw Error('Publication invalide')}
export async function guest(fragment,phrase,cancel){
  const origin=publicationOrigin(fragment)
  const protectedLink=publicationProtected(fragment)
  if(protectedLink && !phrase) throw Object.assign(Error(),{code:'phrase'})
  requireValue(confirm('Autoriser ce relais indépendant à recevoir votre droit de lecture ? Vérifiez son adresse.\n'+origin))
  const controller=new AbortController(),signal=AbortSignal.any([cancel,controller.signal])
  let remote
  try{remote=await openPublication(fragment,origin,phrase,signal)}
  catch(error){
    if(protectedLink && !error.status) throw Object.assign(Error(),{code:'phrase'})
    throw error
  }
  const paths=new Map(remote.entries.map(item=>[item.path,item]))
  const entries=remote.entries.map(item=>{
    const parts=item.path.split('/'),name=parts.pop(),parent=paths.get(parts.join('/'))
    requireValue(!parts.length || parent?.folder)
    return {...item,name,parent:parent?.id||'',modified:0,tags:[],favorite:false,resume:0}
  })
  const files=new Map(remote.entries.filter(e=>!e.folder).map(e=>[e.id,e]))
  const lock=()=>controller.abort()
  if(globalThis.BroadcastChannel){
    const notices=new BroadcastChannel('guuu-pub1')
    const address=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(fragment.slice(6).replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))))
    notices.onmessage=({data})=>{if(data===address.id) lock()}
    signal.addEventListener('abort',()=>notices.close(),{once:true})
  }
  async function* chunks(id,start=0,control={}){
    const stop=AbortSignal.any([signal,control.signal].filter(Boolean))
    const entry=files.get(id)
    requireValue(entry && Number.isSafeInteger(start) && start>=0 && start<=Math.ceil(entry.size/part))
    for(let i=start*part;i<entry.size;i+=part){
      await control.wait?.()
      stop.throwIfAborted()
      let bytes
      try{bytes=await remote.read(entry,i,Math.min(entry.size,i+part),stop)}
      catch(error){
        if([404,409].includes(error.status)) lock()
        throw error
      }
      if(stop.aborted){bytes.fill(0);stop.throwIfAborted()}
      yield bytes
    }
  }
  const preferences={theme:'',audio:'',subtitle:''}
  return {access:'reader',autonomous:true,expires:PERMANENT,signal,lock,chunks,entries,preferences,
    get locked(){return signal.aborted},fileSignal:()=>signal,
    view:()=>({entries,preferences,history:[],playlists:[],profiles:[]}),
    async read(id){
      requireValue(files.get(id)?.size<=256*1024**2)
      const blocks=[]
      try{
        for await(const bytes of chunks(id)) blocks.push(bytes)
        signal.throwIfAborted()
        return new Blob(blocks,{type:'application/octet-stream'})
      }finally{for(const bytes of blocks) bytes.fill(0)}
    }}
}

export async function manage(session,ids=[]){
  const dialog=document.createElement('dialog')
  dialog.setAttribute('aria-label','Partages autonomes')
  document.body.append(dialog)
  const add=(tag,text='',parent=dialog)=>{
    const node=document.createElement(tag)
    node.textContent=text
    parent.append(node)
    return node
  }
  const controller=new AbortController()
  const close=()=>{
    controller.abort()
    dialog.close()
    dialog.remove()
    session.signal.removeEventListener('abort',close)
  }
  session.signal.addEventListener('abort',close,{once:true})
  dialog.oncancel=event=>{event.preventDefault();close()}
  add('h2','Permanent autonome · copie chiffrée')
  add('button','Fermer et interrompre la tâche').onclick=close
  const status=add('p')
  status.setAttribute('role','status')
  let resume
  const pause=add('button','Suspendre après le bloc')
  pause.hidden=true
  pause.onclick=()=>{
    if(resume) resume()
    else {
      pause.textContent='Reprendre'
      resume=()=>{resume=null;pause.textContent='Suspendre après le bloc'}
    }
  }
  const wait=async()=>{
    while(resume){
      controller.signal.throwIfAborted()
      await new Promise(resolve=>setTimeout(resolve,200))
    }
  }
  const group=add('fieldset')
  dialog.showModal()
  async function run(fn,failure){
    if(group.disabled) return
    group.disabled=true
    status.textContent='Opération en cours…'
    try{
      controller.signal.throwIfAborted()
      session.signal.throwIfAborted()
      status.textContent=await fn() || ''
    }catch(error){
      status.textContent=failure || (error.message?.startsWith('Activation à vérifier')?'Activation à vérifier. Conservez le kit.':'') || (error.status===409?'Conflit de version. Rouvrez le partage.':
        'Action non confirmée. Vérifiez la configuration, le réseau et la sélection. Synchronisez puis réessayez.')
    }finally{resume?.();pause.hidden=true;group.disabled=false}
  }
  function action(label,fn,failure){
    add('button',label,group).onclick=()=>run(fn,failure)
  }
  function field(label,type='text',value=''){
    const input=add('input','',add('label',label,group))
    input.type=type
    input.autocomplete='off'
    input.spellcheck=false
    input.value=value
    return input
  }
  await run(async()=>{
    const context=await session.publicationContext(ids,controller.signal)
    const {registry,source,signal,entries,validate}=context
    signal.addEventListener('abort',()=>registry.close(),{once:true})
    const records=await registry.list()
    let config=records.find(r=>r.id==='config')
    validate()
    if(!config || !ids.length){
      add('p','Option désactivée sans configuration. Utilisez un bucket privé distinct approuvé et une clé dédiée sans suppression ni administration.',group)
      const base=field('Client invité HTTPS de confiance','url',config?.base || (location.protocol==='https:'?location.origin+location.pathname:''))
      const origin=field('Origine HTTPS du relais','url',config?.origin)
      const token=field('Jeton propriétaire','password')
      const url=field('URL du bucket de publication','url',config?.url)
      const region=field('Région','text',config?.region)
      const access=field('Clé d’accès dédiée','password')
      const secret=field('Secret dédié','password')
      const approve=field('Isolation et droits minimaux vérifiés par l’administrateur','checkbox')
      action('Tester et enregistrer',async()=>{
        const site=new URL(base.value)
        requireValue(approve.checked && site.protocol==='https:' && !site.username && !site.password && !site.search && !site.hash &&
          site.origin!==origin.value && new URL(origin.value).origin===origin.value && origin.value.startsWith('https://') && token.value)
        const next={id:'config',base:site.href,origin:origin.value,token:token.value,url:url.value,region:region.value,
          accessKey:access.value,secretKey:secret.value,isolated:true}
        const target=destination(source,next)
        if(!confirm('Autoriser le contrôle du relais '+next.origin+' et la création d’un objet de test conservé sur '+next.url+' ?')) return
        const host=new URL(next.url).hostname
        const name=host.slice(0,host.indexOf('.'))
        const canonical='https://'+host.slice(name.length+1)+'/'+name
        const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical))
        const destinationHash=btoa(String.fromCharCode(...new Uint8Array(hash))).replaceAll('+','-').replaceAll('/','_').slice(0,43)
        const response=await fetch(next.origin+'/portable/publications/v1/capabilities',{method:'POST',body:JSON.stringify({destinationHash}),
          headers:{Authorization:'Bearer '+next.token,'Content-Type':'application/json'},redirect:'error',credentials:'omit',cache:'no-store',signal})
        const capabilities=await response.json()
        requireValue(response.ok && capabilities.enabled && capabilities.creation && capabilities.versions.includes(1))
        next.proof=await target.probe(signal)
        validate()
        await registry.save(next)
        config=next
        token.value=access.value=secret.value=''
        return 'Configuration enregistrée. Identité contrôlée.'
      })
    }
    add('p','Le relais et la copie doivent rester disponibles. Le lien est transférable. Les suppressions dans le Drive ne retirent aucune copie. Les téléchargements peuvent subsister.',group)
    function show(record){
      const link=field('Adresse privée','text',record.base+record.fragment)
      link.readOnly=true
      action('Copier l’adresse',async()=>{await navigator.clipboard.writeText(link.value);return 'Adresse copiée.'})
    }
    const kitPhrase=field('Phrase indépendante du kit (16 caractères minimum)','password')
    const kit=field('Kit de gestion chiffré à copier ou restaurer')
    action('Restaurer le kit',async()=>{
      await registry.importKit(kit.value,kitPhrase.value)
      kit.value=kitPhrase.value=''
      return 'Kit restauré. Rouvrez ce panneau.'
    })
    if(entries.length){
      const total=entries.reduce((n,e)=>n+e.size,0)
      add('p',entries.length+' éléments · '+total+' octets à lire, transférer et stocker, hors métadonnées et anciennes versions. Des frais peuvent s’appliquer.',group)
      const tree=add('pre',entries.map(e=>JSON.stringify(e.path)+(e.folder?'/':' · '+e.size+' o')).join('\n'),group)
      tree.style.maxHeight='28vh'
      tree.style.overflow='auto'
      const phrase=field('Phrase facultative (16 caractères minimum, à envoyer séparément)','password')
      add('small','Une phrase faible peut être devinée hors ligne. Pour la changer, créez un autre lien et révoquez le précédent.',group)
      const send=previous=>async()=>{
        validate()
        requireValue(config && (!previous || (previous.origin===config.origin && !phrase.value)))
        const target=destination(source,config)
        const before=new Set(previous?.paths||[]),after=new Set(entries.map(e=>e.path))
        const prior=new Map(previous?.selection?.map(e=>[e.path,e]))
        const changed=entries.filter(e=>before.has(e.path) && (!e.sourceHash || prior.get(e.path)?.sourceHash!==e.sourceHash)).map(e=>e.path)
        const diff=previous?'\nAjouts : '+JSON.stringify([...after].filter(p=>!before.has(p)))+'\nRetraits : '+JSON.stringify([...before].filter(p=>!after.has(p)))+'\nModifiés ou à revérifier : '+JSON.stringify(changed)+'\nLes copies conservées seront vérifiées.':''
        if(!confirm('Publier exactement cette sélection vers '+config.url+' via '+config.origin+' ?'+diff)) return
        const base=previous?.base||config.base
        const save=record=>{
          validate()
          return registry.save({...record,base,paths:[...after]})
        }
        pause.hidden=false
        const put=async(...args)=>{await wait();validate();return target.put(...args)}
        const read=async(...args)=>{await wait();return context.read(...args)}
        const record=await publish({read,check:context.check,entries,signal,origin:config.origin,token:config.token,put,save,matches:target.matches,
          phrase:phrase.value,previous,progress:n=>status.textContent=n+' / '+total+' octets'})
        validate()
        phrase.value=''
        if(previous){
          for(const key of ['attempt','staged','commit','beginId'])delete previous[key]
          Object.assign(previous,record,{base,paths:[...after]})
        }
        show({...record,base})
        return 'Publication vérifiée. Exportez votre kit.'
      }
      action('Créer un nouveau partage autonome',send())
      for(const record of records) if(record.id!=='config' && !record.revoked)
        action('Actualiser ou reprendre · '+record.id,send(record))
    }
    for(const record of records){
      if(record.id==='config') continue
      add('h3',record.id+' · version '+record.version,group)
      if(record.unverified || record.commit) add('p','Activation à vérifier. Conservez le kit.',group)
      else if(record.version && !record.revoked) show(record)
      action('Exporter le kit',async()=>{
        kit.value=await registry.exportKit(record.id,kitPhrase.value)
        kitPhrase.value=''
        kit.select()
        return 'Copiez le kit et conservez sa phrase séparément.'
      })
      if(!record.revoked) action('Retirer l’accès',async()=>{
        if(!confirm('Révoquer définitivement cet accès sur '+record.origin+' ?')) return
        validate()
        await revokePublication(record)
        if(globalThis.BroadcastChannel){
          const notices=new BroadcastChannel('guuu-pub1')
          notices.postMessage(record.id)
          notices.close()
        }
        await registry.save({...record,revoked:true})
        close()
        alert('Révocation confirmée.')
      },'Révocation non confirmée. Réessayez.')
      action('Retirer de ma liste',async()=>{
        if(!confirm('Le lien restera actif. Sans kit vous perdrez la gestion. Continuer ?')) return
        await registry.remove(record.id)
        close()
      })
    }
  })
}
