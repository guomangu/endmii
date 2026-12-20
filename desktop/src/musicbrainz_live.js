// Explicit GTK integration test. Real transport, public fixture, no user vault.
(async()=>{
  if(window.endmiiLiveStarted) return
  window.endmiiLiveStarted=true
  const load=name=>import(new URL('./catalog-'+name+'.js',location.href).href)
  const {specialistPanel,identifiedClient}=await load('specialists')
  const {configureOnline,onlineRequest,onlineStats}=await load('transport')
  const {createKnowledge}=await load('knowledge')
  if(!identifiedClient()) throw Error('unidentified')
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const controller=new AbortController()
  const session={id:'a'.repeat(64),access:'owner',signal:controller.signal,
    openCatalogKnowledge:()=>createKnowledge(session,key,{profileId:session.id,origin:location.origin,prefix:'live-test'})}
  configureOnline(session,{enabled:true,providers:['musicbrainz'],profile:'standard'})
  const host=document.createElement('main')
  document.body.append(host)
  const log=[]
  let failure,selected
  const request=async spec=>{
    try{
      const url=new URL(spec.url)
      if(url.origin!=='https://musicbrainz.org'||!url.pathname.startsWith('/ws/2/release/')||log.length>=2)
        throw Error('unexpected request')
      const res=await onlineRequest(session,{...spec,taskId:'live',groupId:'public'})
      log.push(spec.operation+'='+res.status)
      if(!res.ok) throw Error(log.join(' ')+' retry='+(res.headers.get('Retry-After')||'unknown')+
        (spec.operation==='details'?' mbid='+url.pathname.split('/').pop():''))
      return res
    }catch(error){failure=error;throw error}
  }
  const until=async fn=>{
    const limit=Date.now()+15000
    for(;;){
      if(failure) throw failure
      const value=fn()
      if(value) return value
      if(Date.now()>limit) throw Error('timeout '+log.join(' '))
      await new Promise(resolve=>setTimeout(resolve,80))
    }
  }
  const dispose=specialistPanel(host,{kind:'music',title:'Abbey Road',signal:session.signal,
    enabled:id=>id==='musicbrainz',allowed:()=>true,request,accept:item=>{selected=item}})
  host.querySelector('summary').click()
  host.querySelector('button').click()
  const card=await until(()=>[...host.querySelectorAll('article')].find(el=>
    el.querySelector('strong')?.textContent.toLowerCase()==='abbey road'))
  // Leave time between search and the explicit confirmation of the edition.
  await new Promise(resolve=>setTimeout(resolve,8000))
  const buttons=[...card.querySelectorAll('button')]
  buttons.find(b=>b.textContent.includes('pistes')).click()
  await until(()=>card.querySelectorAll('p').length>1)
  buttons.find(b=>b.textContent.includes('Associer')).click()
  await until(()=>selected)
  const stats=onlineStats(session)
  if(stats.sent!==2||!selected.tracks?.length) throw Error('missing tracks '+log.join(' '))
  dispose()
  controller.abort()
  document.title='live-ok '+log.join(' ')+' mbid='+selected.id+' tracks='+selected.tracks.length+' bytes='+stats.bytes
})().catch(err=>{document.title='live-failed '+(err.code||err.message)})
true
