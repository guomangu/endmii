// The Windows launcher has an ephemeral HTTP origin. Its encrypted catalogue
// belongs to this document only. Export exactly one opaque envelope, never flags.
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
export function createWindowsProfiles(){
  let rows=[]
  function bridge(operation,next){
    if(operation==='readProfiles') return rows.map(manual)
    check(operation==='writeProfiles' && Array.isArray(next) && next.length<=32)
    check(new Set(next.map(row=>row.id)).size===next.length)
    rows=next.map(row=>{
      check(Object.keys(row).length===7 && row.auto===false && row.suspended===false)
      return manual(row)
    })
    return true
  }
  function exportProfile({id,generation}){
    const row=rows.find(item=>item.id===id && item.generation===generation)
    check(row)
    return JSON.stringify({type,...envelope(row)})
  }
  function importProfile(text){
    check(typeof text==='string' && text.length<=maxProfileBytes)
    const row=manual(JSON.parse(text))
    // Reject duplicate fields, unknown versions and any extra user data.
    check(text===JSON.stringify({type,...envelope(row)}))
    const previous=rows.find(item=>item.id===row.id)
    if(previous) check(exportProfile(previous)===text)
    else check(rows.length<32)
    rows=[row,...rows.filter(item=>item!==previous)]
  }
  return {bridge,importProfile,exportProfile,clear(){rows=[]}}
}
