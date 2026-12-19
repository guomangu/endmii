// Optional Auto-Login Controller (Section 3 — Cahier consolidé 04).
// Explicit opt-in only ("Connexion automatique"), never pre-checked, never
// silently migrated from a remembered password, single designated profile,
// suspended immediately on lock, logout, forget, revocation, or unlock failure.

const STORAGE_KEY='guuu-autologin-consent-v1'

export function createAutoLoginManager(storage=globalThis.localStorage){
  let suspended=false

  function readState(){
    try{
      const raw=storage?.getItem(STORAGE_KEY)
      if(!raw) return null
      const parsed=JSON.parse(raw)
      if(parsed && typeof parsed.profileId==='string' && typeof parsed.generation==='number' && parsed.enabled===true){
        return parsed
      }
      return null
    }catch{ return null }
  }

  function writeState(state){
    try{
      if(!state) storage?.removeItem(STORAGE_KEY)
      else storage?.setItem(STORAGE_KEY,JSON.stringify(state))
    }catch{ /* ignore storage errors */ }
  }

  return {
    // Explicit user opt-in after vault validation. Never pre-checked.
    enable(profile){
      if(!profile?.id || !profile.validated || profile.importedUnvalidated){
        throw new Error('Le profil doit être validé avant d’activer la connexion automatique.')
      }
      const prev=readState()
      const generation=(prev?.profileId===profile.id ? prev.generation : 0)+1
      suspended=false
      writeState({profileId:profile.id,generation,enabled:true,grantedAt:Date.now()})
      return {profileId:profile.id,generation,enabled:true}
    },

    isEnabledFor(profile){
      const state=readState()
      return !!(state && state.enabled===true && profile?.id && state.profileId===profile.id)
    },

    // Explicit lock suspends auto-login for the current session without necessarily erasing consent
    // (user must manually unlock before auto-login can resume).
    markLocked(){ suspended=true },
    clearLockSuspension(){ suspended=false },

    // Revoke consent and delete any native secret.
    async revoke(deleteNativeSecret){
      suspended=true
      writeState(null)
      if(typeof deleteNativeSecret==='function') await deleteNativeSecret()
    },

    // Single-shot startup check. Returns { attempted, unlocked, reason }.
    async attemptStartup({profile, hasExternalRequest=false, isBackNavigation=false, readSecret, unlock}){
      if(hasExternalRequest) return {attempted:false,unlocked:false,reason:'external-request'}
      if(isBackNavigation) return {attempted:false,unlocked:false,reason:'back-navigation'}
      if(suspended) return {attempted:false,unlocked:false,reason:'suspended'}
      const state=readState()
      if(!state || state.enabled!==true) return {attempted:false,unlocked:false,reason:'no-consent'}
      if(!profile || profile.id!==state.profileId) return {attempted:false,unlocked:false,reason:'profile-mismatch'}
      if(!profile.validated || profile.importedUnvalidated) return {attempted:false,unlocked:false,reason:'unvalidated-profile'}

      try{
        const secret=await readSecret(profile)
        if(!secret){
          suspended=true
          return {attempted:true,unlocked:false,reason:'no-secret'}
        }
        await unlock(profile,secret)
        return {attempted:true,unlocked:true,reason:'ok'}
      }catch(error){
        // Suspend any further automatic retry on failure (bad password, revoked access, etc.)
        suspended=true
        return {attempted:true,unlocked:false,reason:error?.code || 'unlock-failed'}
      }
    }
  }
}
