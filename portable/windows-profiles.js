// A native launch passes a private capability by fragment. Preview stays in memory.
// Export exactly one opaque envelope, never flags or local credentials.
const type='GUUU-windows-profile-v1'
export const maxProfileBytes=17000
function check(value){
  if(!value) throw new Error('Profil Windows invalide ou incompatible.')
}
function envelope({version,id,generation,salt,ciphertext}){
  check(version===1 && [id,generation].every(value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)))
  check(typeof salt==='string' && /^[a-f0-9]{32}$/.test(salt))
  check(typeof ciphertext==='string' && ciphertext.length<=16384 && /^(?:[a-f0-9]{2}){30,8192}$/.test(ciphertext))
  return {version,id,generation,salt,ciphertext}
}
function manual(row){
  return {...envelope(row),auto:false,suspended:false}
}
export function encodeProfile(row){
  return JSON.stringify({type,...envelope(row)})
}
export function decodeProfile(text){
  check(typeof text==='string' && text.length<=maxProfileBytes)
  const row=manual(JSON.parse(text))
  check(text===encodeProfile(row))
  return row
}
export function createWindowsProfiles(){
  let rows=[], revision, pending=false
  const match=globalThis.location?.hash.match(/^#guuu-session=([a-f0-9]{64})([.]paste)?$/)
  const token=match?.[1]
  const persistent=!!token && location.protocol==='http:' && location.hostname==='127.0.0.1' &&
    location.pathname==='/portable/' && window===window.top
  if(persistent) history.replaceState(null,'',location.pathname)
  const encode=list=>list.map(r=>[r.id,r.generation,r.salt,r.ciphertext].join(':')).join('\n')
  async function exchange(next){
    check(!pending && (!next || revision))
    pending=true
    try {
      const body=next?'write:'+revision+'\n'+encode(next):'read'
      const response=await fetch('/profiles',{method:'POST',credentials:'omit',cache:'no-store',
        mode:'same-origin',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{'X-GUUU-Session':token,'Content-Type':'application/octet-stream'},body})
      check(response.ok && Number(response.headers.get('Content-Length'))<=540000)
      const [version,...lines]=(await response.text()).split('\n')
      check(/^[a-f0-9]{64}$/.test(version) && lines.length>0 && lines.length<=32)
      const saved=lines.length===1 && !lines[0]?[]:lines.map(line=>{
        const parts=line.split(':')
        check(parts.length===4)
        const [id,generation,salt,ciphertext]=parts
        return manual({version:1,id,generation,salt,ciphertext})
      })
      check(new Set(saved.map(r=>r.id)).size===saved.length)
      if(next) check(encode(next)===encode(saved))
      revision=version
      rows=saved
      return next?true:rows.map(manual)
    }finally{pending=false}
  }
  function bridge(operation,next){
    if(operation==='readProfiles') return persistent?exchange():rows.map(manual)
    check(operation==='writeProfiles' && Array.isArray(next) && next.length<=32)
    check(new Set(next.map(row=>row.id)).size===next.length)
    const checked=next.map(row=>{
      check(Object.keys(row).length===7 && row.auto===false && row.suspended===false)
      return manual(row)
    })
    if(persistent) return exchange(checked)
    rows=checked
    return true
  }
  function exportProfile({id,generation}){
    const row=rows.find(item=>item.id===id && item.generation===generation)
    check(row)
    return encodeProfile(row)
  }
  function importProfile(text){
    const row=decodeProfile(text)
    if(persistent) return exchange().then(()=>insert(row,text))
    insert(row,text)
  }
  function insert(row,text){
    const previous=rows.find(item=>item.id===row.id)
    if(previous) check(exportProfile(previous)===text)
    else check(rows.length<32)
    const next=[row,...rows.filter(item=>item!==previous)]
    if(persistent) return exchange(next)
    rows=next
  }
  // The token never leaves this closure. DPAPI state is shared across ports.
  async function localState(operation,key,value,expected){
    const history=/^guuu\.(sent|received)\.v1\.[a-f0-9]{64}$/.test(key)
    const id=history || operation==='clearProfile'?key:key.match(/^guuu\.routes\.v3\.([a-f0-9]{64})$/)?.[1]
    check(persistent && (history || /^[a-f0-9]{64}$/.test(id)))
    async function request(command,store=history?'history':'routes'){
      const response=await fetch('/profiles',{method:'POST',credentials:'omit',cache:'no-store',
        mode:'same-origin',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{'X-GUUU-Session':token,'Content-Type':'application/octet-stream'},body:store+':'+command})
      check(response.ok && Number(response.headers.get('Content-Length'))<=(store==='history'?8388608:32768))
      const [version,...lines]=(await response.text()).split('\n')
      check(/^[a-f0-9]{64}$/.test(version) && lines.length>0 && lines.length<=64)
      const data=new Map()
      for(const row of lines){
        if(!row && lines.length===1) break
        const index=row.indexOf(':'),profile=row.slice(0,index)
        const pattern=store==='history'?/^guuu\.(sent|received)\.v1\.[a-f0-9]{64}$/:/^[a-f0-9]{64}$/
        check(index>0 && pattern.test(profile) && !data.has(profile))
        data.set(profile,row.slice(index+1))
      }
      return {data,version}
    }
    const write=({version,data},store)=>request('write:'+version+'\n'+[...data].map(([key,row])=>key+':'+row).join('\n'),store)
    if(operation==='clearProfile'){
      const state=await request('read','history')
      const removed=state.data.delete('guuu.sent.v1.'+id)
      if(state.data.delete('guuu.received.v1.'+id) || removed) await write(state,'history')
    }
    const state=await request('read'), {data}=state
    if(operation==='get') return data.get(id)??null
    if(history){
      const {sha256}=await import('./crypto.js')
      check(expected===await sha256(data.get(id)??''))
    }
    if(operation==='set') data.set(id,value)
    else{
      check(operation==='remove' || operation==='clearProfile')
      if(!data.delete(id)) return true
    }
    const result=await write(state)
    check(result.data.get(id)===data.get(id))
    return true
  }
  return {persistent,paste:persistent && !!match[2],localState,bridge,importProfile,exportProfile,clear(){rows=[]}}
}
