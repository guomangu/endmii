import {dailyLimit} from './catalog-plan.js'
import {verifyShopUrl} from './catalog-shop.js'
import {nativeLedger} from './catalog-native-ledger.js'

// Device-wide anonymous rate ledger. No URL, title, source ID, credentials,
// response or account label is ever stored here. Task counters use opaque keys.
const families={coverart:'coverart',itunes:'itunes',openopus:'openopus',bnf:'bnf',openlibrary:'openlibrary',tvmaze:'tvmaze',wikipedia:'wikimedia',wikidata:'wikimedia',commons:'wikimedia',musicbrainz:'musicbrainz'}
const hosts={coverart:['coverartarchive.org'],itunes:['itunes.apple.com'],openopus:['api.openopus.org'],bnf:['catalogue.bnf.fr'],openlibrary:['openlibrary.org'],tvmaze:['api.tvmaze.com','static.tvmaze.com'],wikidata:['www.wikidata.org'],
  wikipedia:['fr.wikipedia.org'],commons:['commons.wikimedia.org','upload.wikimedia.org'],musicbrainz:['musicbrainz.org']}
const rules={coverart:[2250,30,60000],itunes:[5000,12,60000],openopus:[3000,20,60000],bnf:[3000,20,60000],openlibrary:[2000,30,60000],tvmaze:[1000,10,10000],wikimedia:[7500,8,60000],musicbrainz:[1250,8,10000]}
const profiles={economy:[2,100,2],standard:[3,500,2],rich:[5,5,3]}
const day=86400000, leaseMs=30000, imageMax=512000
const failure=(code,retryAt)=>Object.assign(new Error(code),{code,retryAt})
const budget=(scope,retryAt)=>Object.assign(failure('budget',retryAt),{scope,groupOnly:scope==='group'})
const abort=()=>new DOMException('Annulé','AbortError')
const empty=()=>({families:{},starts:[],tasks:{},generation:0})
function delay(ms,signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},ms)
    function cancel(){clearTimeout(timer);reject(abort())}
    signal.addEventListener('abort',cancel,{once:true})
  })
}

// The callback must stay synchronous so no network work occupies a transaction.
export function createMemoryLedger(){
  let state=empty()
  return async change=>{
    const draft=structuredClone(state)
    const result=change(draft)
    if(result.write) state=draft
    return result
  }
}
function browserLedger(){
  let connection
  function open(){
    return connection??=new Promise((resolve,reject)=>{
      const req=indexedDB.open('endmii-editorial-rate-v1',1)
      req.onupgradeneeded=()=>req.result.createObjectStore('rate')
      req.onerror=req.onblocked=()=>reject(failure('storage'))
      req.onsuccess=()=>{
        req.result.onversionchange=()=>{req.result.close();connection=null}
        resolve(req.result)
      }
    })
  }
  return async (change,readOnly=false)=>{
    const db=await open()
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('rate',readOnly?'readonly':'readwrite'), store=tx.objectStore('rate')
      const req=store.get(1)
      let result,error
      req.onsuccess=()=>{
        try{
          const state=req.result??empty()
          result=change(state)
          if(result.write) store.put(state,1)
        }catch(e){error=e;tx.abort()}
      }
      tx.oncomplete=()=>resolve(result)
      tx.onabort=()=>reject(error||failure('storage'))
    })
  }
}
const defaultLedger=globalThis.guuuCatalogSegments?nativeLedger(empty):typeof indexedDB==='undefined'&&globalThis.process?.versions?.node?createMemoryLedger():browserLedger()
async function token(...parts){
  const bytes=new TextEncoder().encode(JSON.stringify(parts))
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('')
}
function usage({starts,times=[]},value,now){
  const limit=dailyLimit(value)
  const recent=times.filter(t=>t>now-day)
  for(const r of starts) if(!r.image&&r.time>now-day) recent.push(r.time)
  const used=recent.length
  // Lowering the cap may require multiple expirations. Zero is a deliberate pause.
  const retryAt=limit!=='auto'&&limit>0&&used>=limit?recent.sort((a,b)=>a-b)[used-limit]+day:undefined
  return {used,limit,retryAt}
}
export async function dailyUsage(limit,{ledger=defaultLedger,now=Date.now}={}){
  try{return await ledger(state=>usage(state,limit,now()),true)}
  catch{throw failure('storage')}
}
function debit(state,s,taskId,groupId,now){
  const [groupMax,taskMax,providerMax]=profiles[s.profile]
  const cap=(name,max)=>Number.isSafeInteger(s.limits?.[name])?Math.min(max,s.limits[name]):max
  state.starts=state.starts.filter(r=>r.time>now-day)
  // Only timestamps are needed for completed metadata debits. Keep exact
  // expirations when switching from automatic pacing to a manual budget.
  if(state.times) state.times=state.times.filter(t=>t>now-day)
  if(state.starts.length>512){
    const active=new Set(Object.values(state.families).filter(f=>f.lease>now).map(f=>f.generation))
    state.starts=state.starts.filter(r=>{
      if(r.image||active.has(r.generation)) return true
      ;(state.times??=[]).push(r.time)
      return false
    })
  }
  // Expire only inactive tasks, never silently reset while a selection is live.
  if(!state.sweep||now>=state.sweep){
    for(const [id,value] of Object.entries(state.tasks)) if(value.last<now-90*day) delete state.tasks[id]
    state.sweep=now+day
  }
  const task=state.tasks[taskId]??={spent:0,groups:{}}
  task.last=now
  const group=task.groups[groupId]??={spent:0,providers:[],search:0,detail:0}
  const kind=/search/i.test(s.operation)?'search':'detail'
  if(s.image){
    if(s.profile==='economy'&&s.limited&&!s.explicit) throw budget('image')
    if(state.starts.reduce((n,r)=>n+r.bytes,0)+imageMax>cap('imageBytes',25*1024**2)) throw budget('image')
  }else{
    if(task.spent>=cap('task',taskMax)) throw budget('task')
    if(dailyLimit(s.limits?.daily)!=='auto'){
      const {used,limit,retryAt}=usage(state,s.limits?.daily,now)
      if(used>=limit) throw budget('daily',retryAt)
    }
    if(group.spent>=cap('group',groupMax)||s.profile==='economy'&&group[kind])
      throw budget('group')
    if(!group.providers.includes(s.provider)){
      if(group.providers.length>=cap('providers',providerMax)) throw budget('group')
      group.providers.push(s.provider)
    }
    group[kind]++
    group.spent++
    task.spent++
  }
  // An unfinished reservation survives a crash. Never log the query or URL.
  state.starts.push({time:now,image:!!s.image,bytes:s.image?imageMax:0,generation:++state.generation,
    task:taskId,provider:s.provider,operation:s.image?'image':kind,policy:1,status:null})
  return state.generation
}

function reserve(state,s,task,group,now,max){
  const family=families[s.provider], [interval,count,window]=rules[family]
  const f=state.families[family]??={starts:[],factor:1,failures:0,successes:0}
  if(f.denied) throw failure('denied')
  const active=Object.values(state.families).filter(x=>x.lease>now)
  if(f.lease>now||active.length>=max||active.some(x=>x.task===task)) return {wait:100}
  f.starts=f.starts.filter(t=>t>now-window)
  const next=Math.max(f.until||0,f.next||0,f.starts.length>=count?f.starts[0]+window:0)
  if(next>now) return {wait:next-now,retryAt:next}
  const generation=debit(state,s,task,group,now)
  f.task=task
  f.generation=generation
  f.lease=now+leaseMs
  f.starts.push(now)
  f.next=now+interval*f.factor
  return {write:true,generation,expires:f.lease}
}
function finish(state,s,generation,started,now,status,header,bytes,random){
  const family=families[s.provider], f=state.families[family]
  if(f.generation!==generation) return {}
  f.lease=0
  // The actual dispatch may be later than commit (another tab, suspension).
  // Advance both the rolling window and spacing before releasing the lease.
  if(started!=null){
    f.starts[f.starts.length-1]=started
    f.next=Math.max(f.next,started+rules[family][0]*f.factor)
    const reservation=state.starts.find(r=>r.generation===generation)
    if(reservation) reservation.time=started
  }
  if(s.image&&bytes!=null){
    const charge=state.starts.find(r=>r.generation===generation)
    if(charge) charge.bytes=bytes
  }
  if(status===401||status===403) f.denied=true
  const record=state.starts.find(r=>r.generation===generation)
  if(record) Object.assign(record,{status,finished:now,received:bytes??null})
  const overloaded=status===429||status===503&&family==='musicbrainz'
  if(overloaded||status>=500||status===0){
    f.failures++
    f.successes=0
    const server=header&&/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-now
    const base=overloaded?(server>0?0:60000):5000
    const backoff=base*Math.min(2,f.failures)*(1+random()*.2)
    if(overloaded) f.factor=Math.min(8,f.factor*2)
    f.until=Math.min(Number.MAX_SAFE_INTEGER,now+Math.ceil(Math.max(server||0,backoff,f.failures>=3?300000:0)))
    if(record) record.retryAt=f.until
    f.next=Math.max(f.next,f.starts.at(-1)+rules[family][0]*f.factor)
  }else if(status>=200&&status<400){
    f.failures=0
    if(++f.successes>=5){ f.factor=Math.max(1,f.factor/2);f.successes=0 }
  }
  return {write:true}
}

async function body(response,max,signal){
  if(Number(response.headers.get('content-length'))>max){
    response.body?.cancel().catch(()=>{})
    throw failure('invalid')
  }
  if(!response.body) return null
  const reader=response.body.getReader(), chunks=[]
  let total=0
  const cancel=()=>reader.cancel().catch(()=>{})
  signal.addEventListener('abort',cancel,{once:true})
  try{
    while(true){
      signal.throwIfAborted()
      const {done,value}=await reader.read()
      if(done) break
      total+=value.byteLength
      if(total>max){cancel();throw failure('invalid')}
      chunks.push(value)
    }
    return new Blob(chunks)
  }finally{signal.removeEventListener('abort',cancel)}
}

export function createScheduler({request=fetch,now=Date.now,wait=delay,ledger=defaultLedger,random=Math.random,
  mobile=globalThis.matchMedia?.('(max-width: 850px)').matches}={}){
  const pending=new Map(), queues=new Map(), running=new Set()
  const counters={sent:0,merged:0,deferred:0,images:0,bytes:0,active:0,byProvider:{},limited:0,unavailable:0,retries:0,notModified:0}
  const epoch=now(), start=performance.now()
  const clock=now===Date.now?()=>Math.max(now(),epoch+Math.floor(performance.now()-start)):now
  let closed=false
  async function transact(change){
    try{return await ledger(change)}
    catch(e){if(['denied','budget'].includes(e?.code)) throw e; throw failure('storage')}
  }
  function valid(sub){
    try{return !closed&&!sub.spec.signal?.aborted&&sub.spec.allowed()===true}
    catch{return false}
  }
  async function execute(job){
    const {signal}=job.control
    let s,ticket,send
    for(;;){
      signal.throwIfAborted()
      const sub=[...job.subs].find(valid)
      if(!sub) throw abort()
      s=sub.spec
      send=sub.send
      // Domain separation: the public task digest is not the salt for group
      // names. The original opaque task and scope are never stored here.
      const [task,group]=await Promise.all([token('task',s.scope,s.taskId),token('group',s.scope,s.taskId,s.groupId)])
      if(!valid(sub)) continue
      ticket=await transact(state=>valid(sub)?reserve(state,s,task,group,clock(),mobile?2:4):{wait:1})
      if(!ticket.wait) break
      if(ticket.wait>15000) throw failure('limit',ticket.retryAt)
      await wait(ticket.wait,signal)
    }
    let status=-1,header,bytes,started
    const timer=setTimeout(()=>job.control.abort(),20000)
    counters.active++
    try{
      if(![...job.subs].some(sub=>sub.spec===s&&valid(sub))) throw abort()
      if(clock()>=ticket.expires) throw failure('limit',clock())
      started=clock()
      counters.sent++
      if(s.retry||s.operation==='recover') counters.retries++
      if(s.image) counters.images++
      counters.byProvider[s.provider]=(counters.byProvider[s.provider]||0)+1
      status=0
      const response=await Promise.resolve(send(signal)).catch(e=>{
        if(signal.aborted||e?.name==='AbortError'){status=-1;throw abort()}
        throw failure('network')
      })
      status=response.status

      if(status===503) counters.unavailable++
      if(status===304) counters.notModified++
      header=response.headers.get('Retry-After')
      const blob=await body(response,s.image?imageMax:3000000,signal)
      signal.throwIfAborted()
      bytes=blob?.size||0
      counters.bytes+=bytes
      // MediaWiki can signal backpressure inside an HTTP 200. Normalize
      // before the cache sees it and before releasing the shared lease.
      if(status===200&&families[s.provider]==='wikimedia'&&!s.image&&blob){
        const text=await blob.text()
        if(/ratelimited|maxlag/.test(text)){
          let data
          try{data=JSON.parse(text)}catch{}
          const limited=e=>e?.code==='ratelimited'||e?.code==='maxlag'
          if(limited(data?.error)||Array.isArray(data?.errors)&&data.errors.some(limited)) status=429
        }
      }
      if(status===429) counters.limited++
      return ()=>new Response(blob,{status,headers:response.headers})
    }finally{
      counters.active--
      clearTimeout(timer)
      await transact(state=>finish(state,s,ticket.generation,started,clock(),status,header,bytes,random))
    }
  }
  async function pump(family){
    if(running.has(family)) return
    running.add(family)
    const q=queues.get(family)
    let last,turn=0
    while(q.length){
      // Alternate tasks, prioritise direct requests, serve oldest every fourth turn.
      let i=0
      if(++turn%4){
        i=q.findIndex(j=>j.direct&&j.task!==last)
        if(i<0) i=Math.max(0,q.findIndex(j=>j.task!==last))
      }
      const job=q.splice(i,1)[0]
      last=job.task
      let result,error
      try{result=await execute(job)}
      catch(e){
        error=e
        if(['budget','limit','storage','denied'].includes(e?.code)) counters.deferred++
      }
      if(pending.get(job.key)===job) pending.delete(job.key)
      for(const sub of job.subs){
        sub.spec.signal?.removeEventListener('abort',sub.cancel)
        try{
          if(!valid(sub)) sub.reject(abort())
          else if(error) sub.reject(error)
          else sub.resolve(result())
        }catch(e){sub.reject(e)}
      }
    }
    running.delete(family)
  }
  function run(spec,send=signal=>request(spec.url,{signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'})){
    return new Promise((resolve,reject)=>{
      if(closed||spec.signal?.aborted) throw abort()
      if(!spec.scope||!spec.taskId||!Object.hasOwn(profiles,spec.profile)||!Object.hasOwn(families,spec.provider)||
        typeof spec.allowed!=='function'||!spec.allowed()) throw failure('denied')
      let url
      try{ url=new URL(spec.url) }catch{throw failure('invalid')}
      if(url.protocol!=='https:'||url.password||url.username||!hosts[spec.provider].includes(url.host)) throw failure('invalid')
      if(spec.image&&spec.profile==='economy'&&spec.limited&&!spec.explicit) throw budget('image')
      if(spec.provider==='coverart' && (!spec.interactiveOnly||spec.deferred||spec.operation!=='details'||spec.image||
         !/^https:\/\/coverartarchive\.org\/release\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(spec.url))) throw failure('invalid')
      if(spec.provider==='itunes'&&(spec.image||spec.operation!=='search'||
         !(spec.kind===undefined?['music','film','series','audiobook']:[spec.kind]).some(kind=>verifyShopUrl(spec.url,kind)))) throw failure('invalid')
      const family=families[spec.provider]
      const key=JSON.stringify([spec.scope,spec.provider,spec.operation,spec.url,!!spec.image,spec.profile,spec.limits])
      let job=pending.get(key)
      if(!job||job.control.signal.aborted){
        job={key,control:new AbortController(),subs:new Set(),task:spec.taskId,direct:spec.explicit}
        pending.set(key,job)
        if(!queues.has(family)) queues.set(family,[])
        queues.get(family).push(job)
      }else counters.merged++
      const sub={spec,send,resolve,reject,cancel(){
        job.subs.delete(sub)
        reject(abort())
        if(!job.subs.size) job.control.abort()
      }}
      job.subs.add(sub)
      spec.signal?.addEventListener('abort',sub.cancel,{once:true})
      pump(family)
    })
  }
  return {run,stats:()=>({...counters,byProvider:{...counters.byProvider},queued:pending.size-counters.active}),
    close(){
      closed=true
      for(const job of pending.values()) job.control.abort()
    }}
}
