// Synthetic HTTP workload only. Keep connection setup in the measurement,
// disable connection reuse and never retry a request behind the client's back.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {request as http} from 'node:http'
import {createInterface} from 'node:readline'
import {setTimeout as wait} from 'node:timers/promises'

export function transport(configs){
  const tokens=new Set(configs.map(c=>c.token))
  assert.equal(tokens.size,configs.length)
  const sensitive=['PRIVATE_LOAD_','PRIVATE KEY',...tokens]
  function confidential(data){
    assert(!sensitive.some(v=>data.includes(v)),'Donnée privée dans la charge HTTP')
  }
  const stats={requests:0,requestBytes:0,responseBytes:0,statuses:{},refusals:0,lostAcks:0,interrupted:0}
  let relay,lose=false
  async function start(){
    assert(!relay)
    const {PGHOST,LD_LIBRARY_PATH}=process.env
    assert.match(PGHOST,/^\/tmp\/guuu-pg-[a-zA-Z0-9]{9}$/)
    const child=spawn(process.argv[2],[],{
      env:{PGHOST,LD_LIBRARY_PATH},stdio:['ignore','pipe','pipe']
    })
    const state={child,closed:once(child,'close'),logs:'',crash:false}
    relay=state
    for(const stream of [child.stdout,child.stderr])stream.on('data',part=>{
      if(state.logs.length<128)state.logs+=part.toString().slice(0,128)
    })
    const input=createInterface({input:child.stdout})
    try{
      const ready=once(input,'line',{signal:AbortSignal.timeout(10000)})
      const [origin]=await Promise.race([ready,state.closed])
      assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin),'Relais local indisponible')
      state.origin=origin
    }catch(error){
      child.kill('SIGKILL')
      await state.closed
      relay=null
      throw error
    }finally{input.close()}
  }
  async function stop(crash=false){
    const state=relay
    if(!state)return
    relay=null
    state.crash=crash
    const signal=crash?'SIGKILL':'SIGTERM'
    state.child.kill(signal)
    const timer=setTimeout(()=>state.child.kill('SIGKILL'),3000)
    try{
      const [,reason]=await state.closed
      assert.equal(reason,signal)
      confidential(state.logs)
      assert(state.logs===state.origin+'\n','Sortie inattendue du relais')
    }finally{clearTimeout(timer)}
  }
  async function request(route,token,body){
    const state=relay
    assert(state?.origin && tokens.has(token) && ['pull','append','latest'].includes(route))
    const wire=JSON.stringify(body)
    confidential(wire)
    stats.requests++
    // Fixed simulated RTT. No traffic can be redirected to a restarted relay.
    await wait(25)
    let reply
    try{
      if(state.crash)throw Object.assign(Error(),{code:'ECONNRESET'})
      assert(state===relay)
      stats.requestBytes+=Buffer.byteLength(wire)
      reply=await new Promise((resolve,reject)=>{
        const req=http(state.origin+'/'+route,{method:'POST',agent:false,signal:AbortSignal.timeout(15000),
          headers:{origin:state.origin,'content-type':'application/json',authorization:'Bearer '+token}},res=>{
          let data=''
          res.setEncoding('utf8')
          res.on('data',part=>{data+=part})
          res.on('error',reject)
          res.on('end',()=>resolve({status:res.statusCode,data}))
        })
        req.on('error',reject)
        req.end(wire)
      })
    }catch(error){
      if(!state.crash || !['ECONNRESET','ECONNREFUSED','EPIPE'].includes(error.code))throw error
      stats.interrupted++
      throw Object.assign(Error('Relais interrompu'),{code:'CRASH'})
    }
    const {status,data}=reply
    confidential(data)
    stats.responseBytes+=Buffer.byteLength(data)
    stats.statuses[status]=(stats.statuses[status]??0)+1
    await wait(25)
    if(status!==200){
      stats.refusals++
      throw Object.assign(Error('Refus HTTP '+status),{status})
    }
    const result=JSON.parse(data)
    if(lose && route==='append'){
      assert(Number.isSafeInteger(result.seq) && result.seq>0)
      lose=false
      stats.lostAcks++
      throw Object.assign(Error('Accusé perdu'),{code:'LOST_ACK'})
    }
    return result
  }
  async function limits(){
    const {token,org,space,doc,device}=configs[0]
    const pull={org,space,doc,device,generation:1,epoch:1,channel:'text',after:0}
    const otherOrg=configs.find(c=>c.org!==org && c.doc===doc && c.device===device)
    const otherDoc=configs.find(c=>c.org===org && c.doc!==doc && c.device===device)
    assert(otherOrg && otherDoc)
    await assert.rejects(request('pull',token,{...pull,doc:'x'.repeat(2049)}),{status:413})
    for(const other of [otherOrg,otherDoc]){
      await assert.rejects(request('pull',token,{...pull,org:other.org,doc:other.doc}),
        err=>[401,403].includes(err.status))
    }
    const {messages}=await request('pull',token,pull)
    assert(Array.isArray(messages) && messages.every(row=>row.org===org && row.doc===doc))
  }
  return {start,stop,request,limits,loseAck(){assert(!lose);lose=true},report:()=>structuredClone(stats)}
}
