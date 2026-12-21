// Service URLs are always constructed by a connector. Anonymous requests
// never inherit the Drive's headers, authorization, credentials or referrer.
import {specialist,identifiedClient} from './catalog-specialists.js'
import {verifyShopUrl} from './catalog-shop.js'
import {sha256} from './crypto.js'
import {createScheduler} from './catalog-scheduler.js'
import {createResume} from './catalog-resume.js'

const origins={
  itunes:['https://itunes.apple.com'],
  coverart:['https://coverartarchive.org'],
  bnf:['https://catalogue.bnf.fr'],
  openlibrary:['https://openlibrary.org'],
  openopus:['https://api.openopus.org'],
  musicbrainz:['https://musicbrainz.org'],
  tvmaze:['https://api.tvmaze.com','https://static.tvmaze.com'],
  wikidata:['https://www.wikidata.org'],
  wikipedia:['https://fr.wikipedia.org'],
  commons:['https://commons.wikimedia.org','https://upload.wikimedia.org']
}
const contexts=new WeakMap()
const error=code=>Object.assign(new Error('Requête éditoriale interrompue.'),{code})

export function configureOnline(session,options={}){
  if(!session?.signal || session.signal.aborted) return
  let context=contexts.get(session)
  if(!context){
    context={scheduler:null,controller:new AbortController(),errors:0,config:{},flights:new Map(),joined:0}
    contexts.set(session,context)
    session.signal.addEventListener('abort',()=>{
      context.controller.abort()
      context.scheduler?.close()
      context.db?.close()
      contexts.delete(session)
    },{once:true})
  }
  const config={
    enabled:options.enabled===true,
    automatic:options.automatic===true,
    providers:Array.isArray(options.providers)?options.providers.filter(p=>Object.hasOwn(origins,p)).sort():[],
    profile:['economy','standard','rich'].includes(options.profile)?options.profile:'economy',
    limits:{...options.limits}
  }
  if(JSON.stringify(context.config)!==JSON.stringify(config)){
    context.controller.abort()
    context.controller=new AbortController()
    context.config=config
  }
}
export function automaticEnabled(session,provider){
  return contexts.get(session)?.config.automatic===true&&enabled(session,provider)
}
export function enabled(session,provider){
  const c=contexts.get(session)
  return !!(c?.config.enabled && Object.hasOwn(origins,provider) &&
    c.config.providers.includes(provider) && !session.signal.aborted && !session.locked)
}
async function knowledge(session,c){
  if(!c.opening){
    c.opening=Promise.resolve().then(()=>session.openCatalogKnowledge()).then(db=>{
      if(session.signal.aborted){db.close();throw error('cancelled')}
      c.db=db
      return db
    }).catch(()=>{
      c.opening=undefined
      throw error('storage')
    })
  }
  return c.opening
}
export function onlineStats(session){
  const c=contexts.get(session)
  const scheduler=c?.scheduler?.stats()||{}
  const cache=c?.db?.stats()||{}
  return {limited:0,unavailable:0,retries:0,notModified:0,sent:0,merged:0,deferred:0,images:0,bytes:0,active:0,queued:0,byProvider:{},
    ...scheduler,merged:(scheduler.merged||0)+(c?.joined||0),hits:cache.hits||0,negative:cache.negative||0,
    revalidated:cache.notModified||0,errors:c?.errors||0,cache}
}
export async function purgeOnline(session,provider){
  const c=contexts.get(session)
  if(!c||!Object.hasOwn(origins,provider)) throw error('denied')
  c.controller.abort()
  c.controller=new AbortController()
  const db=await knowledge(session,c)
  await db.purge(provider)
}
export async function cachedEntities(session,url,allowed){
  const c=contexts.get(session)
  if(!c || !allowed() || session.locked) return
  const db=await knowledge(session,c)
  const response=await db.resolve({scope:session.id,provider:'wikidata',url,allowed,cacheOnly:true})
  if(response && allowed()) return (await response.json()).entities
}
export async function readKnownEpisodes(session,item,allowed){
  const c=contexts.get(session)
  if(!c || !allowed() || item?.provider!=='TVmaze' || !Number.isSafeInteger(item.id)) return []
  try{
    const db=await knowledge(session,c)
    const result=await db.readEpisodes(item.id,session.id,allowed)
    return allowed()&&!session.signal.aborted?result:[]
  }catch{return []}
}
function delay(ms,signal){
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},ms)
    function cancel(){clearTimeout(timer);reject(error('cancelled'))}
    signal.addEventListener('abort',cancel,{once:true})
  })
}
export async function onlineRequest(session,input,init={}){
  const c=contexts.get(session), {provider,url}=input
  if(!enabled(session,provider) || !input.groupId || !input.taskId || !session.id ||
     typeof input.allowed!=='function' || !input.allowed()) throw error('denied')
  if(provider==='coverart' && (!identifiedClient()||typeof globalThis.guuuCoverIndex!=='function'||
      input.interactiveOnly!==true||input.deferred||input.image||input.operation!=='details'||
      input.kind!=='music'||url!=='https://coverartarchive.org/release/'+input.releaseId)) throw error('denied')
  if(provider==='itunes'&&(input.interactiveOnly!==true||input.deferred||
      input.image||input.operation!=='search'||!verifyShopUrl(url,input.kind))) throw error('denied')
  if(specialist(provider) && (input.interactiveOnly!==true||input.deferred||
      (input.operation!=='search'&&!(provider==='musicbrainz'&&input.operation==='details'))||
      provider==='musicbrainz'&&!identifiedClient())) throw error('denied')
  const target=new URL(url)
  if(!origins[provider].includes(target.origin)||target.username||target.password||target.hash||
     !['search','details','image'].includes(input.operation)) throw error('invalid')
  const signal=AbortSignal.any([session.signal,c.controller.signal,input.signal,init.signal].filter(Boolean))
  const allowed=()=>!signal.aborted && enabled(session,provider) && input.allowed()
  const spec={...input,signal,allowed,profile:c.config.profile,limits:c.config.limits,
    scope:session.id,explicit:true,limited:!!globalThis.navigator?.connection?.saveData}
  const check=()=>{if(!allowed()) throw error('cancelled')}
  check()
  const key=JSON.stringify([spec.provider,spec.scope,spec.url,!!spec.image])
  let operation=c.flights.get(key)
  if(!operation||operation.control.signal.aborted){
    const control=new AbortController(), subscribers=new Set()
    const active=()=>!control.signal.aborted && [...subscribers].some(member=>member.allowed())
    const shared={...spec,signal:control.signal,allowed:active}
    operation={subscribers,control}
    c.flights.set(key,operation)
    operation.work=Promise.resolve().then(async()=>{
      // Same-origin tabs check the encrypted cache again after a concurrent
      // publication. The browser lock's name cannot expose search terms.
      const run=()=>execute(session,c,shared)
      const locks=globalThis.navigator?.locks
      if(!locks||spec.image) return run()
      const name='editorial-'+await sha256(key)
      return locks.request(name,{signal:control.signal},run)
    }).finally(()=>{if(c.flights.get(key)===operation) c.flights.delete(key)})
  }else{
    c.joined++
    spec.onTransfer?.('merged')
  }
  return new Promise((resolve,reject)=>{
    const detach=()=>{
      operation.subscribers.delete(spec)
      signal.removeEventListener('abort',cancel)
      if(!operation.subscribers.size) operation.control.abort()
    }
    function cancel(){detach();reject(error('cancelled'))}
    operation.subscribers.add(spec)
    signal.addEventListener('abort',cancel,{once:true})
    operation.work.then(response=>{
      try{check();resolve(response.clone())}catch(e){reject(e)}
    },reject).finally(detach)
  })
}

async function execute(session,c,spec){
  const {provider,url,signal,allowed}=spec
  const check=()=>{if(!allowed()) throw error('cancelled')}
  const send=async (validators={},recovery=false,retry=false)=>{

    check()
    const headers=new Headers()
    if(['wikidata','wikipedia','commons'].includes(provider) && !spec.image) headers.set('Api-User-Agent','Endmii/0.1 (https://github.com/guomangu/endmii)')
    for(const [name,value] of new Headers(validators)){
      if(['if-none-match','if-modified-since'].includes(name)) headers.set(name,value)
    }
    const scheduler=c.scheduler??=createScheduler()
    spec.onTransfer?.('queued')
    return scheduler.run({...spec,retry,operation:recovery?'recover':spec.operation},async transportSignal=>{
      // Subscribers can disappear independently. The scheduler owns this
      // request's lifetime and checks the remaining consents at departure.
      const timeout=AbortSignal.timeout(10000)
      spec.onTransfer?.('sent')
      return fetch(url,{headers,credentials:'omit',cache:'no-store',redirect:'error',
        signal:AbortSignal.any([transportSignal,timeout]),referrerPolicy:'no-referrer'})
    })
  }
  try{
    // One foreground store query. No replay, projection, validators or result
    // persistence. Only the anonymous device budget is updated.
    if(provider==='itunes') return await send()
    if(provider==='coverart'){
      const scheduler=c.scheduler??=createScheduler()
      for(let hop=0;hop<3;hop++){
        check()
        const res=await scheduler.run(spec,async transportSignal=>{
          transportSignal.throwIfAborted()
          check()
          const {body,status,retry}=await globalThis.guuuCoverIndex(spec.releaseId,hop>0)
          transportSignal.throwIfAborted()
          const headers={'Cache-Control':'no-store','Content-Type':'application/json'}
          if(retry) headers['Retry-After']=retry
          return new Response(body?JSON.stringify(body):null,{status,headers})
        })
        check()
        if(![301,302,303,307,308].includes(res.status)) return res
      }
      throw error('invalid')
    }
    const db=await knowledge(session,c)
    for(let i=0;;i++){
      check()
      try{
        let sent=false
        const response=spec.image?await send({},false,i>0):await db.resolve(spec,headers=>{
          const recovery=sent
          sent=true
          return send(headers,recovery,i>0)
        })
        check()
        if(!sent&&!spec.image) spec.onTransfer?.('hits')
        if(spec.deferred && [429,500,502,503,504].includes(response.status)){
          const header=response.headers.get('Retry-After')
          const at=header&&/^\d+$/.test(header)?Date.now()+1000*Number(header):Date.parse(header)
          const limit=response.status===429
          throw Object.assign(error(limit?'limit':'network'),{retryAt:at||(limit?Date.now()+60000:undefined)})
        }
        if(spec.interactiveOnly||![500,502,503,504].includes(response.status)||i>=2) return response
      }catch(reason){
        check()
        if(spec.interactiveOnly||spec.deferred||i>=2||reason.code!=='network') throw reason
      }
      await delay(5000*2**i*(1+Math.random()/5),signal)
    }
  }catch(reason){
    if(signal.aborted) throw error('cancelled')
    c.errors++
    throw reason
  }
}

export async function syncKnowledge(session,options){
  if(session.access!=='owner'||session.signal.aborted) throw error('denied')
  if(!contexts.has(session)) configureOnline(session)
  const db=await knowledge(session,contexts.get(session))
  return db.sync(options)
}

export async function resumeSearches(session,{resolve,change}){
  const {queryTitle,scopedProvider,creditUrl}=await import('./catalog-online.js')
  const providers={tvmaze:'TVmaze',wikidata:'Wikidata'}
  function valid(intent){
    if(!enabled(session,intent.provider)||!Object.hasOwn(providers,intent.provider)||
      !intent.ids.every(id=>session.hasEntry(id))||!resolve(intent)) return false
    if(intent.saved) return intent.saved.provider===providers[intent.provider]&&
      !!creditUrl(intent.saved)&&String(intent.saved.id)===intent.term
    return (intent.provider==='tvmaze'?intent.kind==='series':['film','music'].includes(intent.kind))&&
      !!intent.term&&queryTitle(intent.term)===intent.term
  }
  async function run(intent,signal){
    const {saved,kind,term,taskId,groupId,provider}=intent
    const allowed=()=>!signal.aborted&&valid(intent)
    if(!allowed()) throw error('denied')
    const api=scopedProvider(session,{taskId,groupId,signal,allowed,deferred:true})
    try{
      const data=saved?[await api.details(saved)]:await api.search(term,kind)
      if(!allowed()||!api.canSave()) throw error('denied')
      return data.map(({poster,...fields})=>{
        const values=Object.fromEntries(Object.entries(fields).filter(([,v])=>
          v!=null&&v!==''&&(!Array.isArray(v)||v.length)))
        const item={...saved,...values,provider:providers[provider],enriched:!!saved||!!fields.enriched}
        if(!creditUrl(item)) throw error('invalid')
        return item
      })
    }finally{api.close()}
  }
  return createResume(session,{resolve:valid,run,change})
}
