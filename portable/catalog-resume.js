// One encrypted, session-bound outbox. Only the coordinator owns the network
// and permission checks. Its run callback may return persistable proposals only.
const ttl=24*60*60*1000, capacity=20, maxAttempts=3
const fault=code=>Object.assign(new Error(code),{code})
const copy=value=>structuredClone(value)
const text=(value,max=256)=>typeof value==='string'&&value.length>0&&value.length<=max

function project(input){
  if(!input||!text(input.id)||!text(input.taskId)||!text(input.groupId,8192)||
    !text(input.provider)||!text(input.kind)||!text(input.term)||
    !Array.isArray(input.ids)||!input.ids.length||!input.ids.every(id=>text(id))) throw fault('invalid')
  const {id,taskId,groupId,provider,kind,term,ids,saved}=input
  return {id,taskId,groupId,provider,kind,term,ids:[...new Set(ids)],
    ...(saved==null?{}:{saved:copy(saved)})}
}

export async function createResume(session,{resolve,run,change,now=Date.now,random=Math.random,
  online=()=>globalThis.navigator?.onLine!==false,events=globalThis}){
  const store=await session.openResumeStore()
  const items=new Map()
  let closed=false,blocked=false,timer,active,pumping,writes=Promise.resolve()
  const live=()=>!closed&&!session.signal.aborted
  const allowed=item=>{
    try{return live()&&item.createdAt+ttl>now()&&resolve(item)===true}
    catch{return false}
  }
  function notify(){
    if(live()) change(copy([...items.values()].filter(allowed)))
  }
  function arm(){
    clearTimeout(timer)
    if(!live()||blocked||!items.size) return
    let at=Infinity
    for(const item of items.values()){
      at=Math.min(at,item.createdAt+ttl)
      if(!pumping&&online()&&item.status==='waiting') at=Math.min(at,item.retryAt)
    }
    timer=setTimeout(onWake,Math.max(0,at-now()))
    timer.unref?.()
  }
  function prune(){
    let changed=false
    for(const [id,item] of items) if(!allowed(item)){
      if(active?.item===item) active.control.abort()
      items.delete(id)
      changed=true
    }
    return changed
  }
  // Serialize publication, not network work. A cancellation takes effect before
  // any pending disk write and its tombstone follows the older snapshot.
  function commit(){
    const snapshot=copy([...items.values()])
    const write=writes.then(async()=>{
      try{await store.save(snapshot)}
      catch{
        blocked=true
        clearTimeout(timer)
        active?.control.abort()
        for(const item of items.values()) if(item.status!=='failed'){
          item.status='failed'
          item.reason='storage'
          delete item.results
        }
        notify()
        throw fault('storage')
      }
    })
    writes=write.catch(()=>{})
    return write.then(()=>{notify();arm()})
  }
  async function drain(){
    while(live()&&!blocked&&online()){
      const item=[...items.values()].find(x=>x.status==='waiting'&&x.retryAt<=now())
      if(!item) break
      if(!allowed(item)){items.delete(item.id);await commit();continue}
      const control=new AbortController()
      active={item,control}
      item.attempts++
      item.status='running'
      delete item.reason
      delete item.retryAt
      try{
        await commit() // durable before departure, including attempt number
        if(!live()||control.signal.aborted) continue
        if(!allowed(item)){items.delete(item.id);await commit();continue}
        if(!online()){
          item.status='waiting'
          item.attempts--
          item.retryAt=now()
          await commit()
          break
        }
        let results,error
        try{
          results=await run(copy(item),control.signal)
          if(!Array.isArray(results)) throw fault('invalid')
          results=copy(results)
        }catch(e){error=e||fault('invalid')}
        if(!live()||control.signal.aborted) continue
        if(!allowed(item)) items.delete(item.id)
        else if(!error) Object.assign(item,{status:'done',results})
        else{
          const code=['network','limit','budget','denied','storage'].includes(error.code)?error.code:'invalid'
          item.reason=code
          if((code==='limit'||code==='network')&&item.attempts<maxAttempts){
            const base=code==='limit'&&!Number.isFinite(error.retryAt)?60000:5000
            const delay=Math.ceil(base*item.attempts*(1+random()*.2))
            item.retryAt=Math.max(now()+delay,Number.isFinite(error.retryAt)?error.retryAt:0)
            item.status='waiting'
          }else item.status='failed'
        }
        await commit()
      }finally{active=undefined}
    }
  }
  async function wake(){
    if(!live()) return
    if(prune()) await commit()
    if(blocked) throw fault('storage')
    if(!pumping) pumping=Promise.resolve().then(drain).finally(()=>{pumping=undefined;arm()})
    return pumping
  }
  function onWake(){wake().catch(()=>{})}
  async function add(input){
    if(!live()) throw fault('denied')
    if(blocked) throw fault('storage')
    const createdAt=now(), retryAt=Number.isFinite(input?.retryAt)?Math.max(createdAt,input.retryAt):createdAt
    const item={...project(input),createdAt,attempts:0,status:'waiting',retryAt}
    if(!allowed(item)) throw fault('denied')
    prune()
    if(items.has(item.id)) return
    if(items.size>=capacity) throw fault('budget')
    items.set(item.id,item)
    await commit()
  }
  async function cancel(id){
    if(!live()||!items.delete(id)) return
    if(active?.item.id===id) active.control.abort()
    await commit()
  }
  async function cancelAll(){
    if(!live()) return
    active?.control.abort()
    items.clear()
    await commit()
  }
  async function close(){
    if(closed) return
    closed=true
    clearTimeout(timer)
    session.signal.removeEventListener('abort',onClose)
    for(const event of ['online','pageshow','visibilitychange']) events.removeEventListener?.(event,onWake)
    active?.control.abort()
    items.clear()
    await writes
    await store.close()
  }
  function onClose(){close().catch(()=>{})}
  try{
    session.signal.throwIfAborted()
    const saved=await store.load()
    session.signal.throwIfAborted()
    if(!Array.isArray(saved)||saved.length>capacity) throw fault('invalid')
    let dirty=false
    for(const record of saved){
      const item=project(record)
      const {createdAt,attempts,status,reason,retryAt,results}=record
      if(!Number.isSafeInteger(createdAt)||!Number.isInteger(attempts)||attempts<0||attempts>maxAttempts||
         !['waiting','running','done','failed'].includes(status)||items.has(item.id)) throw fault('invalid')
      Object.assign(item,{createdAt,attempts,status,reason})
      if(status==='running'){
        item.reason='interrupted'
        item.status=attempts>=maxAttempts?'failed':'waiting'
        item.retryAt=now()+5000*attempts
        dirty=true
      }else if(status==='waiting'){
        if(!Number.isFinite(retryAt)||attempts>=maxAttempts) throw fault('invalid')
        item.retryAt=retryAt
      }else if(status==='done'){
        if(!Array.isArray(results)) throw fault('invalid')
        item.results=copy(results)
      }
      if(allowed(item)) items.set(item.id,item)
      else dirty=true
    }
    session.signal.addEventListener('abort',onClose,{once:true})
    for(const event of ['online','pageshow','visibilitychange']) events.addEventListener?.(event,onWake)
    if(dirty) await commit()
    else{notify();arm()}
    return {add,cancel,cancelAll,wake,close}
  }catch(e){await close();throw e}
}
