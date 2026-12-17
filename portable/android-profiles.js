// The packaged top frame receives a native channel after onPageFinished.
const root='https://appassets.androidplatform.net/portable/'
function connect(){
  let port, pending, ready
  const attached=new Promise(resolve=>{ready=resolve})
  window.addEventListener('message',e=>{
    if(!e.isTrusted || e.source || e.data!=='guuu-profiles' || e.ports.length!==1 ||
       (e.origin && e.origin!=='null' && e.origin!==location.origin) || location.href!==root) return
    port?.close()
    port=e.ports[0]
    port.onmessage=({data})=>{
      if(!pending || location.href!==root) return
      try{
        const {id,value}=JSON.parse(data)
        if(id===pending.id) pending.finish(value)
      }catch{pending.finish(null)}
    }
    ready()
  })
  let sequence=0
  return async (op,data=null)=>{
    let timer
    try{
      await Promise.race([attached,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error()),10000)})])
    }finally{clearTimeout(timer)}
    if(pending || location.href!==root) throw Error()
    return new Promise((resolve,reject)=>{
      const id=++sequence
      const finish=value=>{
        clearTimeout(timer)
        pending=null
        if(value===true || Array.isArray(value)) resolve(value)
        else reject(Error())
      }
      pending={id,finish}
      timer=setTimeout(()=>finish(null),15000)
      try{port.postMessage(JSON.stringify({id,op,data}))}catch{finish(null)}
    })
  }
}
export const androidProfiles=typeof window!=='undefined' && window===window.top &&
  location.href===root ? connect() : null
