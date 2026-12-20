// Fixed public example from the Cover Art Archive documentation. No images.
(async()=>{
  if(window.endmiiLiveStarted) return
  window.endmiiLiveStarted=true
  const load=name=>import(new URL('./catalog-'+name+'.js',location.href).href)
  const {configureOnline,onlineRequest,onlineStats}=await load('transport')
  const {shopPanel}=await load('shop-panel')
  const ctrl=new AbortController()
  const session={id:'a'.repeat(64),signal:ctrl.signal,access:'owner'}
  configureOnline(session,{enabled:true,providers:['coverart'],profile:'standard'})
  const host=document.createElement('main')
  document.body.append(host)
  const existing={provider:'MusicBrainz',id:'76df3287-6cda-33eb-8e9a-044b5e15ffdd'}
  let error
  const request=async spec=>{
    try{return await onlineRequest(session,{...spec,taskId:'test',groupId:'one'})}
    catch(e){error=e;throw e}
  }
  const close=shopPanel(host,{existing,kind:'music',allowed:()=>true,request,enabled:id=>id==='coverart',signal:ctrl.signal})
  host.querySelector('summary').click()
  host.querySelector('button').click()
  const status=host.querySelector('[role=status]')
  const deadline=Date.now()+32000
  while(!status.textContent.includes('approuvées')){
    if(error||Date.now()>deadline||!host.querySelector('button').disabled)
      throw Error((error?.code||status.textContent)+' steps='+onlineStats(session).sent)
    await new Promise(resolve=>setTimeout(resolve,80))
  }
  const stats=onlineStats(session)
  if(stats.images||stats.sent>3||stats.sent<1||host.querySelector('img')) throw Error('unexpected media')
  document.title='live-ok steps='+stats.sent+' '+status.textContent
  close()
  ctrl.abort()
})().catch(err=>{document.title='live-failed '+err.message})
true
