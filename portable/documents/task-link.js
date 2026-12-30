// A locator only. It grants no access and never contains a title or a key.
const lifetime=5*60*1000
const expiry=new WeakMap()
function check(ok){
  if(!ok) throw Error('Lien de tâche indisponible ou expiré.')
}
export function validateTaskLink(link){
  check(link && Object.getPrototypeOf(link)===Object.prototype && Reflect.ownKeys(link).length===3)
  const clean={}
  for(const field of ['space','id','revision']){
    const value=Object.getOwnPropertyDescriptor(link,field)?.value
    check(typeof value==='string' && /^[a-f0-9]{64}$/.test(value))
    clean[field]=value
  }
  return clean
}
function key(direction){
  check(direction==='personal' || direction==='team')
  return 'guuu.task-link.v1.'+direction
}
function local(){
  return location.protocol==='http:' && location.hostname==='127.0.0.1' && location.port &&
    document.documentElement.dataset.teamLab==='local' &&
    document.documentElement.dataset.teamUnavailable!=='true'
}
export function sendTaskLink(direction,link){
  const name=key(direction)
  check(local() && location.pathname===(direction==='team'?'/':'/team/'))
  sessionStorage.setItem(name,JSON.stringify({created:Date.now(),link:validateTaskLink(link)}))
}
export function takeTaskLink(direction,onRejected){
  let raw
  try{
    const name=key(direction)
    raw=sessionStorage.getItem(name)
    if(raw===null) return null
    sessionStorage.removeItem(name)
    check(local() && location.pathname===(direction==='team'?'/team/':'/') && raw.length<=512)
    const {created,link}=JSON.parse(raw)
    const result=validateTaskLink(link)
    const now=Date.now()
    check(Number.isSafeInteger(created) && created<=now && now-created<lifetime &&
      JSON.stringify({created,link:result})===raw)
    expiry.set(result,created+lifetime)
    return result
  }catch{
    if(raw!=null) onRejected?.()
    return null
  }
}
export function checkTaskLink(link){
  check(local() && Date.now()<expiry.get(link))
  return validateTaskLink(link)
}
