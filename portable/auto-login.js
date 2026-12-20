// The browser owns the password. Store only an explicit grant tied to the
// validated encrypted profile generation. Never infer consent from autofill.
export const consentKey='guuu-autologin-consent-v2'
export function createAutoLoginManager(storage,origin=globalThis.location?.origin??''){
  let attempted=false, suspended=false
  const db=()=>storage??globalThis.localStorage
  function read(){
    try{
      const grant=JSON.parse(db().getItem(consentKey))
      if(grant?.origin===origin && grant.enabled===true) return grant
    }catch{}
  }
  function write(grant){
    if(grant) db().setItem(consentKey,JSON.stringify(grant))
    else db().removeItem(consentKey)
  }
  const matches=(p,g=read())=>!!(p?.id && g && !p.importing && !p.importedUnvalidated &&
    p.id===g.profileId && p.generation===g.generation)
  const isEnabledFor=p=>{
    const g=read()
    return !suspended && matches(p,g) && g.suspended===false
  }
  return {
    matches,isEnabledFor,
    enable(profile){
      if(!profile?.id || !profile.validated || profile.importedUnvalidated || profile.importing || !profile.generation)
        throw new Error('Profil non validé.')
      const grant={profileId:profile.id,generation:profile.generation,origin,enabled:true,suspended:false,revision:crypto.randomUUID()}
      write(grant)
      suspended=false
      return grant
    },
    markLocked(profile){
      const g=read()
      if(profile && !matches(profile,g)) return
      suspended=true
      if(g) write({...g,suspended:true})
    },
    async revoke(deleteNativeSecret){
      suspended=true
      write(null)
      await deleteNativeSecret?.()
    },
    async attemptStartup({profile,hasExternalRequest=false,isBackNavigation=false,readSecret,unlock}){
      const result=(reason,attempted=false)=>({reason,attempted,unlocked:reason==='ok'})
      if(hasExternalRequest) return result('external-request')
      if(isBackNavigation) return result('back-navigation')
      const g=read()
      if(suspended || attempted || g?.suspended) return result('suspended')
      if(!g) return result('no-consent')
      if(!matches(profile,g)) return result('profile-mismatch')
      if(!profile.validated) return result('unvalidated-profile')
      attempted=true
      const valid=()=>isEnabledFor(profile) && read()?.revision===g.revision
      try{
        const secret=await readSecret(profile)
        if(!valid()) return result('cancelled',true)
        if(!secret) return result('no-secret',true)
        await unlock(profile,secret,valid)
        return result(valid()?'ok':'cancelled',true)
      }catch(error){return result(error?.code||'unlock-failed',true)}
    }
  }
}
