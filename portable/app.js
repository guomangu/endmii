import {entryWindow} from './entry-window.js'
import {purgeArtwork} from './artwork.js'
import {browserPasswordAvailable,browserPasswordId,saveBrowserPassword,readBrowserPassword} from './browser-password.js'
import {createAutoLoginManager,consentKey} from './auto-login.js'
import {reopenWithFastPath,SYNC_STATUS,clearLocalIndex} from './fast-reopen.js'
import {createWindowsProfiles,maxProfileBytes,decodeProfile} from './windows-profiles.js'
import {exportWebProfile,importWebProfile,authorizeAuto,setProfileBridge,listProfiles,prepareProfile,saveProfile,unlockProfile,forgetProfile,setAuto,touchProfile,watchProfile,flushProfile,replaceProfileAnchor,rotateProfilePassword} from './local-profiles.js'
import {androidProfiles} from './android-profiles.js'
import {defaultSort,compareEntries,normalizeSearch as normalize} from './sort.js'
import {decodeAccessFile,inspectIncoming as inspectLegacy,readQR,encodeAccessFile} from './access-file.js'
import {defaultOrigin,parseLink,defaultLinkRoute,validateLaunchBase,restoreContext,accessCode,launchUrl,useLinkProfile,bindLinkStorage,persistLinkRoute,forgetLinkProfile,newLinkRoute,setLinkRoute,resetLinkOrigin,linkOriginPersistent} from './link-origin.js'
import {confirmCreationOrigin,desktopAction,receivedAccess,startPair,receiveAccess,stopHandoff,qr} from './handoff.js'
import {join,approve,ShareError} from './sharing.js'
import {S3Error,normalize as normalizeStorage,discoverVaults} from './s3.js'
import {legacyId,identityV1} from './vault-identity.js'
import {ownerKitEnvelope,readReference,exportReference,exportOwnerKit,inspectOwnerKit,restoreOwnerKit} from './owner-kit.js'
import {inspectMigration,migrate,confirmMigration,MigrationError} from './migration.js'
import {isTrustFileHeader} from './trust.js'
import {open,rebaselineJournalAnchor,VaultError} from './engine.js'
import {exportBackup,restoreBackup,verifyBackup,BackupError} from './backup.js'
import {pickBackupStore} from './local-backup.js'
import {loginConfig,maskPassword,resetLogin,setupLogin,referenceMode,clearDiscovery,clearRepair,clearCredentials,creationV2Available} from './login-form.js'
import {prefillProfile} from './profiles.js'
import {notifyTransfer} from './background.js'
import {tableEnabled,previewShare,openLink,revokeLink,residualUntil,LinkError,PERMANENT} from './links.js'
import {guestSelection,guestCategory as category} from './guest-selection.js'
import {expandQueue,filterQueue} from './play-queue.js'
// Keep media clicks synchronous once a session is displayed. A failed optional
// module must never prevent access to the account or its recovery tools.
let viewer
async function prepareViewer(){
  try { viewer=await import('./viewer.js') }
  catch { /* Report only when a media action is requested. */ }
}
function preview(...args){
  return viewer ? viewer.preview(...args) : Promise.reject(new VaultError('Lecteur indisponible. Rechargez GUUU.'))
}
function download(...args){
  return import('./download.js').catch(()=>{
    throw Object.assign(new Error('Module de téléchargement indisponible. Rechargez GUUU.'),{code:'module'})
  }).then(module=>module.download(...args))
}
function downloadFailure(reason){
  return ['rights','space','network','size','io','module'].includes(reason?.code)
    ? reason.message+' ['+reason.code+']' : 'Téléchargement impossible. Vérifiez la connexion et les droits d’écriture du navigateur.'
}
function closeViewer(){
  return viewer?.closeViewer() ?? Promise.resolve()
}

// The Windows launcher alone marks its HTML. Its transient loopback origin
// may be reused by an unrelated process, so never open a profile store there.
const windowsLauncher=!!document.querySelector('meta[name="guuu-launcher"][content="windows"]')
const windowsProfiles=windowsLauncher?createWindowsProfiles():null
const temporaryWindows=windowsLauncher && !windowsProfiles.persistent
const windowsNotice=windowsProfiles?.persistent?'Profil chiffré protégé par Windows (DPAPI) sur ce compte. Le mot de passe du coffre reste nécessaire.':'Le lanceur Windows utilise une adresse locale temporaire. Le profil reste en mémoire. Pour le conserver, téléchargez-le depuis Paramètres, puis importez ce fichier à la prochaine ouverture.'
// The private Linux WebKit window hands off a single-use native bridge.
const nativeKeyring=!windowsLauncher && window===window.top && location.protocol==='http:' && location.hostname==='127.0.0.1' &&
  location.href===location.origin+'/portable/' && typeof window.takeGuuuKeyring==='function'
  ? window.takeGuuuKeyring() : null
// The private bridge accepts one outstanding request.
let bridgeTail=Promise.resolve()
const keyring=nativeKeyring && ((operation,data)=>{
  const result=bridgeTail.then(()=>nativeKeyring(operation,data))
  bridgeTail=result.catch(()=>{})
  return result
})
// The Windows launcher renews the server lease while the page is alive.
// Preload optional code in case a long sleep interrupts that lease.
if(location.hostname==='127.0.0.1' && !keyring) window.addEventListener('load',()=>{
  const modules=[prepareViewer(),import('./download.js'),import('./vault-backup.js'),import('./zip-export.js')]
  if(windowsLauncher) modules.push(import('./trust.js'),import('./avi.js'),import('./bunny.js'),import('./decoders.js'),import('./pgs.js'))
  void Promise.allSettled(modules)
},{once:true})
const routeStorage=windowsProfiles?.persistent?windowsProfiles.localState:nativeKeyring?window.guuuLocalState:null
if(routeStorage) void bindLinkStorage(routeStorage)
if(windowsLauncher) setProfileBridge(windowsProfiles.bridge)
else if(keyring || androidProfiles) setProfileBridge(keyring || androidProfiles)
function logOpening(stats){
  // Never forward the engine object or error messages to persistent consoles.
  const metrics={}
  for(const key of ['retries','pages','gets','bytes','peak','indexed','nativeJournal','events','accountMs',
    'keyReadyMs','indexedMs','firstPageMs','firstRootMs','listMs','lastGetMs','projectMs','totalMs']){
    if(Number.isFinite(stats[key])) metrics[key]=stats[key]
  }
  if(['ready','failed','cancelled'].includes(stats.outcome)) metrics.outcome=stats.outcome
  if(globalThis.guuuDiagnostics===true) console.info('GUUU · ouverture',metrics)
  return metrics
}
function takeLink(){
  if(!/^#(pub1|code|link|access|pair)=/.test(location.hash)) return ''
  const fragment=location.hash
  history.replaceState(null,'',location.pathname+location.search)
  return fragment
}
let imported, inspectedKit, migrationPlan, migrationTask, verifiedCopy
let initialLink=takeLink()
const $ = id => document.getElementById(id)
const accounts = new Map()
const categories = ['Images','Musique','Vidéos','Documents','Autres']
const trashSection='Corbeille'
const centers=new Set(['Images','Musique','Vidéos'])
const sections = ['Mon Drive','Favoris','Récents','Reprendre','Historique',...categories,trashSection]
let current, pending, hook, parent = '', section = sections[0], generation = 0, busy = false
const text = (tag, value, cls) => {
  const node = document.createElement(tag)
  node.textContent = value
  if (cls) node.className = cls
  return node
}
const button = (label, action, cls) => {
  const node = text('button',label,cls)
  node.type = 'button'
  node.onclick = action
  return node
}
function size(bytes) {
  const n = Math.min(5,Math.floor(Math.log(Math.max(1,bytes))/Math.log(1024)))
  return (bytes/1024**n).toLocaleString('fr-FR',{maximumFractionDigits:1})+' '+['o','Kio','Mio','Gio','Tio','Pio'][n]
}
function progress(message='') {
  const status=$('status')
  if(status.textContent!==message) status.textContent=message
}
function error(message='') { $('error').textContent = message }
const tasks=new Map(), taskDismissals=new Map()
function working(value) {
  if(value) tasks.get('sample')?.abort()
  busy = value
  $('import-busy').hidden=!value
  $('owner-tools').inert=$('migration-form').inert=value
  $('windows-import').inert=$('windows-export').inert=value
  $('local-login').inert=$('auto-setting').inert=value
  for(const id of ['join-form','approve-controls','vault-form','audit-form','verify-form','restore-form','backup-form']) $(id).inert=value
  $('login').inert = $('simple-access').inert = $('back').inert = value
  document.querySelector('.workspace').inert = $('sections').inert = $('destinations').inert = value
  $('destination-back').disabled=value
  $('account-profiles').inert=$('preferences').inert=$('settings').inert=$('playlists').inert=value
  $('theme').disabled=value
  $('add').disabled = $('account').disabled = value
  $('drive').setAttribute('aria-busy',String(value))
}
let connection
// During initial verification, expose only authenticated folder names. Never
// expose files, operations or a Session until the entire journal is consistent.
function folderPreview(signal){
  const panel=$('folder-preview'), list=$('early-folders'), title=$('early-title')
  const children=new Map(), path=[], visible=new Map(), dirty=new Set()
  let timer,limit=60,closed=false,shown
  const up=$('early-up'),more=$('early-more')
  function render(){
    clearTimeout(timer)
    timer=undefined
    if(closed || !children.has('')) return
    const here=path.at(-1),id=here?.id||'',entries=children.get(id)||[]
    // Only folders from the final authenticated projection arrive here. Keep buttons
    // mounted so focus and scroll survive new siblings and child counts.
    if(shown!==id){
      shown=id
      visible.clear()
      dirty.clear()
      list.replaceChildren()
      panel.hidden=false
      title.textContent=here?.name||'Mon Drive'
      up.hidden=!here
    }
    const hideMore=limit>=entries.length
    if(more.hidden!==hideMore) more.hidden=hideMore
    const rows=document.createDocumentFragment()
    for(let i=visible.size;i<Math.min(limit,entries.length);i++){
      const entry=entries[i]
      const row=button(entry.name,()=>{
        if(closed || path.length>=64) return
        path.push(entry)
        limit=60
        render()
        title.focus()
      })
      visible.set(entry.id,row)
      rows.append(row)
      if(children.has(entry.id)) dirty.add(entry.id)
    }
    for(const parent of dirty){
      const row=visible.get(parent)
      const count=children.get(parent).length
      if(!row.lastElementChild) row.append(text('small',''))
      row.lastElementChild.textContent=' · '+count+(count===1?' sous-dossier':' sous-dossiers')
    }
    dirty.clear()
    if(rows.childElementCount) list.append(rows)
  }
  up.onclick=()=>{path.pop();limit=60;render();title.focus()}
  more.onclick=()=>{
    const first=list.childElementCount
    limit+=60
    render()
    list.children[first]?.focus()
  }
  function close(){
    closed=true
    clearTimeout(timer)
    signal.removeEventListener('abort',close)
    children.clear()
    visible.clear()
    dirty.clear()
    path.length=0
    panel.hidden=true
    title.textContent=''
    list.replaceChildren()
    up.onclick=more.onclick=null
  }
  signal.addEventListener('abort',close,{once:true})
  return {close,get target(){return path.at(-1)?.id},receive(entry){
    if(closed) return
    if(!children.has(entry.parent)) children.set(entry.parent,[])
    const siblings=children.get(entry.parent)
    siblings.push(entry)
    if(visible.has(entry.parent)) dirty.add(entry.parent)
    else if(entry.parent!==(shown??'') || (siblings.length>limit && !more.hidden)) return
    if(timer===undefined) timer=setTimeout(render,shown===undefined?0:150)
  }}
}
function wipe(keepDraft=false) {
  $('import-windows-profile').value=''
  $('local-password').value=''
  changing=legacy=recoveryTarget=undefined
  clearImported()
  resetLogin(keepDraft)
  $('join-form').reset()
  clearBackupForms()
  if($('quick')) $('quick').reset()
  $('recovery-key').value=$('recovery-reference').value=''
  $('ack').checked = false
  $('continue').disabled = true
}
let closeAcknowledgement
function acknowledge(key,reference,beforeCreate=false) {
  if(!key || !reference) throw new Error()
  $('recovery-reference').value=reference
  $('before-create').hidden=!beforeCreate
  $('continue').textContent=beforeCreate?'Créer le coffre':'Ouvrir mon espace'
  $('recovery-key').value = key
  $('ack').checked = false
  $('continue').disabled = true
  $('ack').onchange = ()=>{ $('continue').disabled = !$('ack').checked }
  const cancel=$('cancel-create-v2'), dialog=$('recovery')
  cancel.hidden=!beforeCreate
  return new Promise(resolve=>{
    const finish=accepted=>{
      closeAcknowledgement=undefined
      $('recovery-key').value=$('recovery-reference').value=''
      $('ack').checked=false
      $('continue').disabled=true
      cancel.onclick=dialog.oncancel=$('continue').onclick=null
      dialog.close()
      resolve(accepted)
    }
    closeAcknowledgement=()=>finish(false)
    dialog.oncancel=event=>{
      event.preventDefault()
      if(beforeCreate) finish(false)
    }
    if(beforeCreate) cancel.onclick=()=>finish(false)
    $('continue').onclick=()=>{if($('ack').checked) finish(true)}
    dialog.showModal()
  })
}
export function setLoginHook(fn) { hook = fn }
export async function login(config,password,options={}) {
  return signIn(config,password,options,false)
}
// This decision belongs to one authenticated opening, never to the next form.
function validatedConsent(session,remember,signal){
  const dialog=$('validated-consent'), choice=$('validated-password')
  const accept=$('validated-continue'), skip=$('validated-skip')
  const web=browserEnabled()
  if(dialog.open || !remember.checked || autoReason() || session.signal.aborted || signal?.aborted) return false
  $('validated-account').textContent=[session.label, new URL(session.coordinates.url).hostname,session.id.slice(0,8)].join(' · ')
  $('validated-warning').textContent=web?browserWarning:autoWarning
  const silent=$('silent-first')
  silent.parentElement.hidden=!web
  silent.checked=false
  silent.onchange=()=>{if(silent.checked){choice.checked=true;accept.disabled=false}}
  choice.checked=false
  choice.disabled=false
  accept.disabled=true
  return new Promise(resolve=>{
    const listeners=new AbortController()
    const on=(target,name,fn)=>target?.addEventListener(name,fn,{signal:listeners.signal})
    function finish(approved=false){
      const agreed=approved && choice.checked && remember.checked && !autoReason() && web===browserEnabled()
      listeners.abort()
      choice.checked=false
      choice.disabled=accept.disabled=true
      $('validated-account').textContent=$('validated-warning').textContent=''
      dialog.close()
      resolve(agreed && web && silent.checked?'silent':agreed)
    }
    on(choice,'change',()=>{accept.disabled=!choice.checked;if(!choice.checked)silent.checked=false})
    on(accept,'click',()=>finish(true))
    on(skip,'click',()=>finish())
    on(dialog,'cancel',event=>{event.preventDefault();finish()})
    on(dialog,'close',()=>{if(!dialog.open) finish()})
    on(session.signal,'abort',()=>finish())
    on(signal,'abort',()=>finish())
    try{dialog.showModal()}catch{finish()}
  })
}
async function signIn(config,password,options,interactive) {
  if(busy) throw new Error('Une opération est déjà en cours.')
  const ticket = ++generation
  const pairing=options.remember==='pair' && !interactive && !options.kit && !!options.signal
  const pairSignal=pairing?options.signal:undefined
  const kind=pairing?'pair':options.kit?'quick':'direct'
  const recovering=interactive && options.recover && recoveryTarget
  const edit=interactive && !options.local && !options.create && !options.recover && changing
  const save=rememberEnabled() && (interactive || options.kit || pairing) && !options.local && !options.recover &&
    $('remember-'+kind).checked && !/^inbox-[a-f0-9]{64}$/.test(config.username.trim())
  const convert=save && interactive && legacy && Object.keys(legacy).every(k=>legacy[k]===config[k])
  working(true)
  error()
  progress('Ouverture du compte…')
  if(interactive && !options.create){
    connection=new AbortController()
    options.signal=connection.signal
    $('cancel-login').hidden=false
  }
  if(interactive) $('login-progress').scrollIntoView({block:'start'})
  let plannedReference
  if(interactive && options.create && options.version===2){
    options.onReference=prefix=>{plannedReference=prefix}
    options.onRecovery=async(key,reference)=>{
      if(ticket!==generation || plannedReference!==reference) throw new Error()
      const accepted=await acknowledge(key,reference,true)
      if(!accepted){
        plannedReference=undefined
        throw new VaultError('Création annulée. Aucun coffre n’a été créé.')
      }
      return ticket===generation
    }
  }
  const preview=interactive && !options.expected && !options.local && !edit && !options.create && !options.recover ? folderPreview(options.signal) : null
  let session
  try {
    if(!options.recover && password.length < 12) throw new VaultError('Le mot de passe GUUU doit contenir au moins 12 caractères.')
    const start=performance.now()
    let opening
    const onDiagnostics=globalThis.guuuDiagnostics===true || $('opening-metrics').checked
      ? stats=>{opening=logOpening(stats)} : undefined
    const ready=prepareViewer()
    session = await open(config,password,{...options,windowsLauncher,journalAnchor:edit?.journalAnchor ?? config.journalAnchor,anchorProfileId:(options.local || edit)?.id,trustFile:options.trustFile,reference:config.reference,onDiagnostics,onFolder:preview?.receive,onProgress:message=>{
      if(ticket===generation) progress(message)
    }})
    await ready
    if(ticket!==generation) throw new Error()
    options.signal?.throwIfAborted()
    connection=undefined
    $('cancel-login').hidden=true
    if(options.local || edit || options.expected){
      const fingerprint=await session.localFingerprint()
      if(session.access!=='owner' || (options.local && fingerprint!==config.fingerprint) || (edit && fingerprint!==edit.fingerprint) || (options.expected && fingerprint!==options.expected))
        throw new VaultError('Ce coffre ne correspond pas au profil enregistré.')
      if(ticket!==generation) throw new Error()
    }
    pending = session
    const previous=accounts.get(session.connectionId)
    if(previous && previous.session.access!=='owner') throw new VaultError('Verrouillez d’abord l’accès invité à ce compte.')
    if(options.create && options.version!==2) { await acknowledge(session.recovery,session.reference); session.recovery=null }
    if(ticket!==generation) throw new Error()
    progress()
    const remember=$('remember-'+kind)
    const consent=save && rememberEnabled() && session.access==='owner' &&
      await validatedConsent(session,remember,options.signal)
    if(ticket!==generation || pending!==session || session.locked) throw new Error()
    options.signal?.throwIfAborted()
    session.signal.throwIfAborted()
    if(interactive && !options.local && hook && !options.recover) {
      const {url,region,username}=session.coordinates
      try { await hook({url,region,username}) }
      catch { error('Compte ouvert. Mémorisation indisponible sur cet appareil.') }
    }
    if(ticket!==generation) throw new Error()
    let notice=''
    if(keyring && recovering?.auto && session.access==='owner'){
      notice=await invalidateRecovered(recovering,session)
    }
    const browserConsent=consent && browserEnabled()
    if(save && remember.checked && rememberEnabled() && session.access==='owner'){
      const auto=!!(consent && autoEnabled() && keyring && automaticAvailable)
      progress('Protection du profil local…')
      try{
        const nextAnchor=typeof session.saveJournalAnchorV2==='function'
          ? await session.saveJournalAnchorV2(edit?.id).catch(()=>session.journalAnchor())
          : await session.journalAnchor()
        const prepared=await prepareProfile(config,password,{auto,move:!!edit?.move,reference:session.reference,id:edit?.id,generation:edit?.generation,journalAnchor:nextAnchor,fingerprint:await session.localFingerprint(),signal:pairSignal??session.signal})
        if(ticket!==generation) throw new Error()
        pairSignal?.throwIfAborted()
        const profile=await saveProfile(prepared,{signal:pairSignal})
        pairSignal?.throwIfAborted()
        localSessions.set(session,profile)
        notice=temporaryWindows?'Profil prêt en mémoire. Choisissez Paramètres puis Télécharger mon profil pour le conserver.':'Identifiants sauvegardés.'
        if(auto){
          try{
            if(ticket!==generation) throw new Error()
            pairSignal?.throwIfAborted()
            await keyring('savePassword',{...passwordRef(profile),password})
            session.signal.throwIfAborted()
            pairSignal?.throwIfAborted()
            if(ticket!==generation) throw new Error()
            await setAuto(profile.id,true,false,profile.generation)
            profile.suspended=false
          }catch{
            notice='Identifiants sauvegardés. Mot de passe non confirmé, vérifiez le trousseau.'
            await disableAuto(profile)
          }
        }
        if(keyring && (edit?.auto || edit?.suspended)){
          try{await keyring('deletePassword',passwordRef(edit))}
          catch{notice='Ancien mot de passe à supprimer dans le trousseau Linux.'}
        }
        if(convert){
          try{await clearLegacy()}
          catch{notice='Ancienne entrée encore possible. Réessayez sa suppression dans le trousseau.'}
        }
      }catch(reason){notice=reason?.code==='existing_profile'?
        'Coffre ouvert. Profil existant conservé. Pour le remplacer, choisissez « Mettre à jour mes accès » après verrouillage.':
        'Coffre ouvert, identifiants non sauvegardés. Vérifiez le stockage et réessayez à la prochaine connexion.'}
      if(ticket!==generation) throw new Error()
      progress()
    }
    if(options.local){
      const profile=options.local
      localSessions.set(session,profile)
      if(!options.automatic){
        try{
          if(rememberEnabled()) await touchProfile(profile.id,profile.generation,profile,session)
        }catch{
          if(profile.importing) throw new VaultError('Import non enregistré. Vérifiez le stockage avant de réessayer.')
          notice='La reprise locale n’a pas pu être confirmée.'
        }
      }
    }
    if(ticket!==generation) throw new Error()
    if(options.local && rememberEnabled()){
      try{await monitorJournal(session)}
      catch{throw new VaultError('Le repère local de l’historique des modifications ne peut pas être confirmé. Vérifiez le stockage ou reconnectez-vous manuellement.')}
      if(ticket!==generation) throw new Error()
    }
    if(options.local && !options.automatic && options.consent!==undefined && keyring){
      try{
        if(options.consent) await enableAuto(options.local,session,password)
        else await disableAuto(options.local)
        notice=options.consent?'Mot de passe sauvegardé dans le trousseau Linux.':'Mot de passe retiré du trousseau Linux.'
      }catch{notice='Coffre ouvert. Modification non confirmée, vérifiez le trousseau dans Paramètres.'}
      if(ticket!==generation) throw new Error()
    }
    if(options.local || edit){
      const profile=localSessions.get(session) || options.local || edit
      const rows=await listProfiles()
      const valid=rows.find(p=>p.id===profile.id && p.generation===profile.generation)
      if(!valid || (options.automatic && (!autoEnabled() || !rememberEnabled() || (options.guard?!options.guard():!valid.auto || valid.suspended))))
        throw new VaultError('Le profil local a changé. Rechargez la page pour vérifier le coffre sélectionné.')
      if(ticket!==generation) throw new Error()
    }
    if(browserConsent || (options.local && options.consent===true && browserEnabled())){
      const profile=localSessions.get(session)
      if(profile) notice=await requestBrowserSave(profile,session,password,ticket,pairSignal,consent==='silent'||options.silent)
      if(ticket!==generation) throw new Error()
    }
    pairSignal?.throwIfAborted()
    if(previous && previous.session!==session) lockSession(previous.session)
    const label=session.label+' · '+new URL(config.url).hostname+(session.coordinates.reference?' · '+session.id.slice(0,8):'')
    registerSession(session,label)
    pending = undefined
    wipe()
    activate(session,preview?.target)
    if(!options.local) void monitorJournal(session).catch(()=>anchorWarning(session))
    $('opening-report').hidden=!opening
    if(opening){
      opening.treeMs=Math.round(performance.now()-start)
      $('opening-values').textContent=Object.entries(opening).map(([key,value])=>key+' '+value).join(' · ')
      if(globalThis.guuuDiagnostics===true) console.info('GUUU · ouverture avec rendu DOM (ms)',opening.treeMs)
    }
    if(notice) progress(notice)
    return session
  } catch (reason) {
    session?.lock()
    if(ticket===generation){
      progress()
      if(interactive && !options.local) $('accessKey').value=$('secretKey').value=''
    }
    const message = options.signal?.aborted ? 'Connexion annulée. Vous pouvez corriger les champs et réessayer.' :
      (reason instanceof VaultError || reason instanceof S3Error) ? reason.message : 'Ouverture impossible. Vérifiez le mode, l’espace de stockage, la région et les identifiants.'
    if(ticket===generation){
      if(options.local && reason instanceof S3Error && [401,403].includes(reason.status)){
        error(message+' Utilisez « Mettre à jour mes accès » pour renouveler la paire.')
      }else if(options.local && reason?.code==='journal_changed'){
        const d=reason.details||{}
        if($('local-diag')) $('local-diag').hidden=false
        if($('local-diag-result')) $('local-diag-result').textContent=d.detail||message
        if($('local-rebaseline')){
          $('local-rebaseline').hidden=!d.canRebaseline
          if($('local-rebaseline-ack')) $('local-rebaseline-ack').checked=false
          if($('local-rebaseline-apply')) $('local-rebaseline-apply').disabled=true
        }
        if($('local-retry')) $('local-retry').hidden=false
        error(d.detail||message)
      }else if(options.local && reason instanceof S3Error && (reason.status===0 || reason.status===401 || reason.status===403)){
        if($('local-retry')) $('local-retry').hidden=false
        error(message+(reason.status===0?' Vérifiez le réseau puis choisissez Réessayer ou Modifier l’emplacement.':' Vérifiez vos accès S3 puis choisissez Réessayer ou Mettre à jour mes accès.'))
      }else if(options.local && reason?.name==='QuotaExceededError'){
        if($('local-retry')) $('local-retry').hidden=false
        error('Stockage local plein. Libérez de l’espace sur cet appareil puis choisissez Réessayer.')
      }else if(plannedReference){
        $('mode').value='login'
        $('mode').onchange()
        $('vault-reference').value=plannedReference
        $('vault-reference').dispatchEvent(new Event('input'))
        error(message+' Création non confirmée. Vérifiez le préfixe proposé avant toute nouvelle création.')
      }else if(reason?.code==='missing_descriptor' && config.reference && interactive && !options.local){
        $('repair-option').hidden=false
        $('repair-descriptor').checked=false
        error('Descripteur absent. Si la création a été interrompue, cochez la réparation et authentifiez-vous de nouveau.')
      }else error(message)
    }
    throw new Error(message)
  } finally {
    preview?.close()
    if(ticket===generation) {
      pending = undefined
      $('cancel-login').hidden=true
      connection=undefined
      maskPassword()
      if(interactive) $('password').value=''
      working(false)

    }
  }
}
$('mode').onchange = ()=>{
  clearCredentials()
  clearRepair()
  referenceMode()
  const recover = $('mode').value==='recover'
  changing=legacy=recoveryTarget=undefined
  $('remember-direct').checked=false
  $('remember-direct').onchange()
  $('credential').textContent = recover?'Clé de récupération':'Mot de passe GUUU · 12 caractères minimum'
  maskPassword()
  $('password').autocomplete=recover?'off':$('mode').value==='create'?'new-password':'current-password'
  $('password').minLength = recover?1:12
  $('password').value=''
  $('creation').hidden = $('mode').value!=='create'
  $('remember-access').hidden = recover
  $('connect').textContent = ['Se connecter','Créer mon compte','Récupérer mon compte'][$('mode').selectedIndex]
}
$('login').onsubmit = event=>{
  event.preventDefault()
  let config
  try { config=loginConfig() }
  catch(reason) {
    clearCredentials()
    error(reason.message)
    $('error').scrollIntoView({block:'start'})
    return
  }
  const create=$('mode').value==='create'
  if(changing && !create){
    if(config.reference!==changing.reference){
      clearCredentials()
      error('Conservez le préfixe de ce profil ou choisissez une nouvelle connexion.')
      return
    }
    const moved=config.url!==changing.url || config.region!==changing.region
    if(moved && !changing.move){
      clearCredentials()
      error('Choisissez Modifier l’emplacement pour changer de destination.')
      return
    }
    if(!confirm((moved?'Utiliser la copie sur '+config.url+' ? Sans audit, sa fraîcheur reste inconnue. Aucune fusion ne sera effectuée.':'Tester la nouvelle paire S3 sur '+config.url+' ?')+
      ($('remember-direct').checked?' Le profil local sera remplacé après vérification.':' Les accès ne seront pas enregistrés.')+' Les anciennes clés S3 ne seront pas révoquées.')){clearCredentials();return}
  }
  if(imported && config.reference && config.reference!==imported.prefix){
    clearCredentials()
    error('Le préfixe diffère de la référence importée. Vérifiez la copie choisie.')
    return
  }
  const expected=config.reference && imported?.prefix===config.reference?imported.fingerprint:undefined
  const version=create && !$('username').value.trim() && creationV2Available()?2:1
  const repairDescriptor=!!(config.reference && !$('repair-option').hidden && $('repair-descriptor').checked)
  clearRepair()
  void signIn(config,$('password').value,{create,expected,...(create?{version,automatic:true}:{}),repairDescriptor,recover:$('mode').value==='recover'},true).catch(()=>{})
}
const localSessions=new WeakMap()
const rememberEnabled=()=>globalThis.guuuRemember!==false &&
  document.querySelector('meta[name="guuu-remember"]')?.content==='enabled'
const autoEnabled=()=>!windowsLauncher && globalThis.guuuAutoUnlock!==false &&
  document.querySelector('meta[name="guuu-auto-unlock"]')?.content==='enabled'
function anchorWarning(session){
  if(current===session && !session.locked) error('Coffre ouvert. Le repère local de l’historique des modifications n’a pas pu être actualisé.')
}
async function monitorJournal(session){
  const profile=localSessions.get(session)
  if(!profile || !rememberEnabled()) return
  session.bindArtworkProfile?.(profile.id)
  return watchProfile(profile,session,()=>anchorWarning(session))
}
const autoLogin=createAutoLoginManager()
let catalog=[], changing, legacy, recoveryTarget, automaticAvailable=false, linkReceived=false
const controls=['direct','quick','pair']
const webClient=!windowsLauncher && !keyring && !androidProfiles && window===window.top &&
  location.protocol==='https:' && location.hostname!=='appassets.androidplatform.net'
const browserEnabled=()=>webClient && autoEnabled() && rememberEnabled() && browserPasswordAvailable()
const browserWarning='Demander au gestionnaire du navigateur de conserver ce mot de passe. Selon ses réglages, il peut le synchroniser sur vos appareils ou remplir le champ. La connexion automatique est facultative et dépend du navigateur. Sur un appareil partagé, laissez-la désactivée. Supprimez cette entrée depuis le gestionnaire.'
const sentToBrowser='Demande transmise au gestionnaire de mots de passe. Vérifiez que le navigateur a bien enregistré cette entrée.'
async function requestBrowserSave(profile,session,password,ticket,signal,silent=false){
  try{
    const rows=await listProfiles()
    if(ticket!==generation || session.locked || session.access!=='owner' || !browserEnabled() ||
      localSessions.get(session)!==profile || !rows.some(row=>row.id===profile.id && row.generation===profile.generation)) throw new Error()
    signal?.throwIfAborted()
    await saveBrowserPassword(profile,password)
    if(silent){
      if(ticket!==generation || session.locked || !browserEnabled()) throw new Error()
      const latest=await listProfiles()
      if(ticket!==generation || session.locked || !browserEnabled() || !latest.some(p=>p.id===profile.id && p.generation===profile.generation && !p.importing)) throw new Error()
      autoLogin.enable({...profile,validated:true})
      return sentToBrowser+' Une tentative automatique est autorisée au prochain lancement.'
    }
    return sentToBrowser
  }catch{return 'Demande non confirmée. Utilisez votre gestionnaire de mots de passe ou saisissez le mot de passe manuellement.'}
}
const autoWarning='Ouvrir automatiquement ce coffre au lancement de GUUU. Toute personne ayant accès à votre session déverrouillée pourra ouvrir vos fichiers. Réservez cette option à votre ordinateur personnel sécurisé.'
let checking=false, keyringIssue=''
function autoReason(){
  if(!rememberEnabled()) return 'Sauvegarde des identifiants désactivée. Utilisez votre mot de passe à chaque ouverture.'
  if(browserEnabled()) return ''
  if(webClient) return !autoEnabled()?'Sauvegarde du mot de passe désactivée.':'Ce navigateur ne permet pas à GUUU de proposer directement l’enregistrement. Selon ses réglages, votre gestionnaire peut remplir ce champ et synchroniser le mot de passe. Vous pouvez aussi le saisir manuellement.'
  if(keyring && !autoEnabled()) return 'Ouverture automatique désactivée. Utilisez votre mot de passe à chaque ouverture.'
  if(!keyring && !windowsLauncher && !androidProfiles && location.protocol==='http:')
    return 'Ouvrez GUUU sur un site HTTPS de confiance pour utiliser un gestionnaire de mots de passe compatible. Ici, saisissez votre mot de passe manuellement.'
  if(!keyring){
    const platform=windowsLauncher?'Le lanceur Windows':androidProfiles?'L’application Android':'Le navigateur'
    return platform+' ne sauvegarde pas le mot de passe. Saisissez-le à chaque ouverture. L’ouverture automatique nécessite GUUU pour Linux et son trousseau système.'
  }
  if(checking) return 'Vérification du trousseau Linux…'
  if(!automaticAvailable) return (keyringIssue || 'Trousseau Linux indisponible.')+' Déverrouillez manuellement ou revérifiez le trousseau.'
  return ''
}
function localChoice(){
  const profile=selected(), choice=$('auto-local')
  if(browserEnabled()) choice.parentElement.lastChild.textContent='Enregistrer dans le gestionnaire'
  choice.parentElement.hidden=!keyring && !browserEnabled()
  choice.disabled=!!autoReason() || !profile || !!(profile.suspended && !profile.auto)
  const paused=profile?.auto && profile?.suspended || autoLogin.matches(profile) && !autoLogin.isEnabledFor(profile)
  $('auto-local-help').textContent=autoReason() || (paused?'Pour déverrouiller une seule fois, laissez la réactivation décochée. ':'' )+(browserEnabled()?browserWarning:profile?.suspended && !profile.auto?
    'Suppression à vérifier dans Paramètres.':choice.checked?
    (profile?.suspended?'La prochaine connexion manuelle réactivera ce choix. ':'')+autoWarning:
    'Décochée, cette option laisse le coffre verrouillé au lancement.')
}
function settingChoice(){
  const profile=localSessions.get(current)
  const enabled=!!profile?.auto !== !!profile?.suspended
  $('auto-setting').hidden=current?.access!=='owner' || isOwnerInbox()
  $('silent-setting').parentElement.hidden=!webClient || !profile || (!browserEnabled() && !autoLogin.matches(profile))
  $('silent-setting').checked=autoLogin.isEnabledFor(profile)
  $('auto-enabled').parentElement.hidden=!keyring && !browserEnabled()
  $('auto-enabled').disabled=!profile || (!enabled && !!autoReason())
  $('auto-save').textContent=browserEnabled()?'Demander au navigateur d’enregistrer':'Enregistrer dans le trousseau'
  $('auto-setting-help').textContent=profile?.suspended && !profile.auto?
    'Suppression du secret non confirmée. Décochez pour réessayer.':
    autoReason() || (!profile?'Reconnectez-vous en cochant « Sauvegarder les identifiants sur cet appareil », puis choisissez la sauvegarde du mot de passe.':browserEnabled()?browserWarning:autoWarning)
}
function resetSetting(){
  $('auto-confirm-form').hidden=true
  $('auto-password').value=''
  $('auto-feedback').textContent=''
  const profile=localSessions.get(current)
  $('auto-enabled').checked=!!profile?.auto !== !!profile?.suspended
  settingChoice()
}
function updateChoices(){
  for(const kind of controls) $('remember-'+kind).onchange()
  localChoice()
  settingChoice()
  for(const button of document.querySelectorAll('.keyring-retry')){
    button.hidden=!keyring || !autoEnabled() || !rememberEnabled()
    button.disabled=checking
  }
}
async function checkKeyring(){
  if(!keyring || checking) return
  checking=true
  updateChoices()
  try{
    automaticAvailable=await keyring('available')===true
    keyringIssue=''
  }catch{
    automaticAvailable=false
    const reasons={
      'missing-tool':'Installez secret-tool pour accéder au trousseau.',
      storage:'Le stockage persistant du trousseau est indisponible.',
      service:'Le service de secrets Linux ne répond pas.',
      collection:'Vérifiez que le trousseau par défaut est persistant et déverrouillé.',
      catalogue:'Impossible de lire les profils du trousseau.',
      busy:'Le trousseau est occupé.'
    }
    const reason=await keyring('status').catch(()=>null)
    keyringIssue=Object.hasOwn(reasons,reason)?reasons[reason]:''
  }finally{checking=false;updateChoices()}
}
for(const kind of controls){
  const remember=$('remember-'+kind), auto=$('auto-'+kind)
  function sync(){
    remember.disabled=!rememberEnabled()
    if(remember.disabled) remember.checked=false
    auto.parentElement.hidden=auto.disabled=true
    auto.checked=false
    if(temporaryWindows) remember.parentElement.lastChild.textContent='Préparer un profil chiffré à télécharger'
    $('auto-'+kind+'-help').textContent=remember.disabled?'':windowsLauncher?windowsNotice:remember.checked && !autoReason()?
      'Après vérification du coffre, vous pourrez choisir de sauvegarder aussi le mot de passe.':'À utiliser sur un appareil personnel.'
    $('reason-'+kind).textContent=remember.disabled?'Enregistrement de nouveaux identifiants désactivé.':
      autoReason() || ''
  }
  remember.onchange=auto.onchange=sync
  remember.form.addEventListener('reset',()=>queueMicrotask(sync))
}
$('auto-local').onchange=localChoice
for(const retry of document.querySelectorAll('.keyring-retry')) retry.onclick=()=>void checkKeyring()
updateChoices()
if(keyring){
  $('legacy-tools').hidden=false
  $('legacy-load').disabled=!rememberEnabled()
  void checkKeyring()
}
const webPortability=webClient && rememberEnabled()
if(windowsProfiles || webPortability){
  $('windows-import').hidden=false
  if(temporaryWindows) $('migration-save').parentElement.lastChild.textContent='Préparer un profil chiffré de destination à télécharger'
  $('import-windows-profile').onchange=async event=>{
    const file=event.target.files[0],ticket=generation
    event.target.value=''
    if(!file || current || busy) return
    working(true)
    error()
    try{
      if(file.size>maxProfileBytes) throw new Error()
      const text=await file.text()
      if(ticket!==generation) return
      await importWebProfile(text)
      if(ticket!==generation) return
      wipe()
    }catch{
      if(ticket===generation) error('Profil incompatible ou différent de la copie locale. Vérifiez votre fichier de profil avant de réessayer.')
      return
    }finally{if(ticket===generation) working(false)}
    await refreshLocal()
  }
  $('download-windows-profile').onclick=async()=>{
    const session=current, profile=localSessions.get(session), ticket=generation
    if(busy || !profile || session.access!=='owner') return
    working(true)
    error()
    try{
      await flushProfile(session)
      if(ticket!==generation || current!==session || session.locked) return
      const data=windowsProfiles?windowsProfiles.exportProfile(profile):await exportWebProfile(profile)
      if(ticket!==generation || current!==session || session.locked) return
      saveBackup(new Blob([data],{type:'application/json'}),'guuu-profil-'+profile.id.slice(0,8)+'.json')
      progress('Téléchargement demandé. Vérifiez votre fichier avant de fermer GUUU.')
    }catch{if(ticket===generation) error('Profil non exporté. Vérifiez le coffre ouvert puis réessayez.')}
    finally{if(ticket===generation) working(false)}
  }
}
let passwordRevision=0
$('local-password').addEventListener('input',()=>passwordRevision++)
$('browser-unlock').onclick=$('browser-fill').onclick=async event=>{
  const unlock=event.currentTarget.id==='browser-unlock', revision=passwordRevision
  const profile=selected(), ticket=generation
  if(!profile || busy || !browserEnabled() || $('local-login').hidden) return
  if($('local-password').value) return error('Effacez la saisie avant de consulter le gestionnaire.')
  working(true)
  error()
  try{
    const value=await readBrowserPassword(profile)
    if(ticket!==generation || selected()!==profile || $('local-login').hidden) return
    const rows=await listProfiles()
    if(ticket!==generation || selected()!==profile || $('local-login').hidden || !browserEnabled() ||
      !rows.some(row=>row.id===profile.id && row.generation===profile.generation)) throw new Error()
    if(passwordRevision!==revision || $('local-password').value) return
    $('local-password').value=value
  }catch(reason){
    if(ticket===generation) error(reason.code==='cancelled'?'Demande annulée.':reason.code==='mismatch'?
      'Aucun mot de passe correspondant à ce profil.':'Gestionnaire indisponible. Saisissez votre mot de passe.')
    return
  }finally{
    if(ticket===generation){
      working(false)
      $($('local-password').value?'unlock':'local-password').focus()
    }
  }
  if(unlock && ticket===generation && selected()===profile && passwordRevision===revision &&
    $('local-password').value && $('local-password').checkValidity()) await unlockLocal('manual')
}
function localView(show){
  if(show) clearCredentials()
  else $('local-password').value=''
  $('local-login').hidden=!show
  const profile=show && selected()
  $('edit-local').hidden=$('move-local').hidden=!!profile?.importing
  const autocomplete=profile && webClient && autoEnabled() && rememberEnabled()
  $('local-browser-id').value=autocomplete?browserPasswordId(profile):''
  $('local-password').autocomplete=autocomplete?'current-password':'off'
  $('browser-unlock').hidden=$('browser-fill').hidden=!profile || !browserEnabled()
  $('silent-local').parentElement.hidden=!browserEnabled() || !profile || !!profile.importing
  $('silent-local').checked=false
  $('silent-local').parentElement.lastChild.textContent=autoLogin.matches(profile) && !autoLogin.isEnabledFor(profile)?
    'Réactiver la connexion automatique après ce déverrouillage':'Me connecter automatiquement sur cet appareil'
  $('auto-local').checked=!!(keyring && profile?.auto && !profile.suspended)
  if(keyring) $('auto-local').parentElement.lastChild.textContent=profile?.suspended && profile.auto?
    'Réactiver la connexion automatique après ce déverrouillage':'Me connecter automatiquement sur cet appareil'
  localChoice()
  if(show) $('local-password').focus()
}
async function refreshLocal(start=false){
  const ticket=generation
  try{
    const rows=await listProfiles()
    if(ticket!==generation || current || busy || $('access').hidden || document.querySelector('dialog[open]')) return
    catalog=rows
    const select=$('local-select')
    select.replaceChildren(...rows.map(row=>new Option('Coffre '+row.id.slice(0,8),row.id)))
    select.parentElement.hidden=rows.length<2
    $('saved-vaults').hidden=!rows.length
    if(!rows.length){localView(false);return}
    if(start && (linkReceived || location.hash || document.activeElement?.closest('#access') || $('access').getAttribute('aria-busy')==='true')) return
    localView(true)
    if(!start || !autoEnabled() || !rememberEnabled() || performance.getEntriesByType('navigation')[0]?.type==='back_forward') return
    const target=rows.find(p=>!p.importing && (browserEnabled()?autoLogin.isEnabledFor(p):keyring && automaticAvailable && p.auto && !p.suspended))
    if(!target) return
    select.value=target.id
    localView(true)
    if(keyring) return await unlockLocal('auto')
    const revision=passwordRevision
    const result=await autoLogin.attemptStartup({
      profile:{...target,validated:true},
      readSecret:p=>readBrowserPassword(p,{silent:true}),
      unlock:async(_,secret,valid)=>{
        const guard=()=>valid() && browserEnabled() && selected()===target &&
          !linkReceived && !location.hash && !location.search && revision===passwordRevision && !$('local-login').hidden
        if(ticket===generation && guard() && !busy) await unlockLocal('auto',secret,guard)
      }
    })
    if(ticket===generation && !current && !busy && selected()===target && passwordRevision===revision && !result.unlocked)
      error(({'no-secret':'Aucun mot de passe disponible sans interaction.',cancelled:'Intervention du gestionnaire requise.',mismatch:'Le gestionnaire a retourné un autre profil.',unavailable:'Gestionnaire indisponible.'})[result.reason] || 'Déverrouillez manuellement.')
  }catch{
    error('Profils locaux indisponibles. Vérifiez le stockage de cet appareil ou connectez-vous manuellement.')
  }
}
function selected(){return catalog.find(p=>p.id===$('local-select').value)}
function manual(){
  localView(false)
  wipe()
  error()
  $('url').focus()
}
$('saved-vaults').onclick=()=>{if(!busy){wipe();void refreshLocal()}}
$('local-select').onchange=()=>{error();localView(true)}
$('other-vault').onclick=manual
$('recover-local').onclick=()=>{
  manual()
  $('mode').value='recover'
  $('mode').onchange()
  recoveryTarget=selected()
}
async function invalidateRecovered(profile,session){
  // The keyring only releases the designated, unsuspended generation.
  // Never send the recovery phrase to it, or remove an unrelated secret.
  let verified=false
  try{
    if(!autoEnabled() || profile.suspended) throw new Error()
    const secret=await keyring('loadPassword',passwordRef(profile))
    const local=await unlockProfile(profile.id,secret,profile.generation)
    const reference=local.reference ?? identityV1(await legacyId(local)).prefix
    verified=reference===session.reference && local.url===session.coordinates.url &&
      local.fingerprint===await session.localFingerprint()
  }catch{ /* Ambiguous ownership: suspend and retain the entry for explicit removal. */ }
  try{
    await keyring('suspendPassword',passwordRef(profile))
    if(!(await listProfiles()).some(p=>p.id===profile.id && p.generation===profile.generation)) throw new Error()
    await setAuto(profile.id,false,true,profile.generation)
    if(!verified) return 'Ouverture automatique suspendue. Correspondance non confirmée, vérifiez l’ancien secret dans le trousseau.'
    await keyring('deletePassword',passwordRef(profile))
    await setAuto(profile.id,false,false,profile.generation)
    return 'Ancien mot de passe supprimé. Pour le sauvegarder de nouveau, cochez « Sauvegarder les identifiants sur cet appareil », reconnectez-vous puis confirmez la sauvegarde du mot de passe après validation du coffre.'
  }catch{return 'Suppression non confirmée. Vérifiez le secret du profil dans le trousseau avant de relancer GUUU.'}
}
function passwordRef({id,generation}){return {id,generation}}
async function disableAuto(profile){
  await keyring('suspendPassword',passwordRef(profile))
  await setAuto(profile.id,false,true,profile.generation)
  profile.auto=false
  profile.suspended=true
  await keyring('deletePassword',passwordRef(profile))
  await setAuto(profile.id,false,false,profile.generation)
  profile.suspended=false
}
$('forget-local').onclick=async()=>{
  const profile=selected()
  if(!profile || busy || !confirm('Oublier ce profil local et ses secrets ? Vérifiez vos reprises de transfert en attente avant de continuer. Les fichiers S3 sont conservés. '+systemTransferWarning+(windowsLauncher?' Supprimez vous-même le fichier téléchargé et ses copies.':webClient?' Supprimez séparément l’entrée '+browserPasswordId(profile).slice(0,13)+' dans le gestionnaire de mots de passe du navigateur.':''))) return
  working(true)
  try{
    if(keyring && (profile.auto || profile.suspended)) await disableAuto(profile)
    if(webClient && autoLogin.matches(profile)) await autoLogin.revoke()
    if(!profile.importing && location.protocol==='https:') localStorage.removeItem('guuu:received:v1:'+profile.id)
    if(!profile.importing) await forgetLinkProfile(profile.id)
    await forgetProfile(profile.id,profile.generation)
    clearCredentials()
    progress('Profil oublié. '+systemTransferWarning)
    error()
    try{
      const {forgetArtwork}=await import('./artwork.js')
      await forgetArtwork(profile.id)
    }catch{error('Profil oublié. Suppression du cache chiffré des pochettes non confirmée.')}
  }catch{error('Oubli incomplet. Un secret peut subsister. Vérifiez votre trousseau et réessayez.')}
  finally{working(false)}
  await refreshLocal()
}
async function unlockLocal(action,secret,guard){
  const row=selected(), ticket=generation
  if(!row || busy || (row.importing && action!=='manual') || (action==='auto' && !autoEnabled())) return
  const profile={...row}
  const choice=$('auto-local')
  const silent=action==='manual' && browserEnabled() && $('silent-local').checked && !row.importing
  const consent=silent?true:action==='manual' && !choice.disabled && choice.checked!==(row.auto && !row.suspended)?choice.checked:undefined
  if((action==='edit' || action==='move') && !$('local-password').reportValidity()) return
  let password=$('local-password').value
  $('local-password').value=''
  working(true)
  progress(action==='auto'?'Ouverture automatique…':'Déverrouillage local…')
  error()
  let config
  const attempt=new AbortController()
  connection=attempt
  $('cancel-login').hidden=false
  try{
    if(action==='auto') password=guard?secret:await keyring('loadPassword',passwordRef(profile))
    attempt.signal.throwIfAborted()
    config=await unlockProfile(profile.id,password,profile.generation,profile)
    attempt.signal.throwIfAborted()
    if(ticket!==generation) return
    if(guard && !guard()) return
    if(action==='edit' || action==='move'){
      config.reference??=identityV1(await legacyId(config)).prefix
      attempt.signal.throwIfAborted()
      if(ticket!==generation) return
      manual()
      changing={...profile,journalAnchor:config.journalAnchor,fingerprint:config.fingerprint,url:config.url,region:config.region,reference:config.reference,move:action==='move'}
      if(config.reference){
        $('vault-reference').value=config.reference
        $('vault-reference').dispatchEvent(new Event('input'))
      }
      for(const field of ['url','region','username']) $(field).value=config[field]
      $('url').dispatchEvent(new Event('input'))
      $('remember-direct').checked=true
      $('remember-direct').onchange()
      $(action==='move'?'url':'accessKey').focus()
      return
    }
  }catch{
    if(ticket===generation) error(attempt.signal.aborted?'Connexion annulée.':guard?'Mot de passe enregistré obsolète ou profil indisponible. Saisissez votre mot de passe.':action==='auto'?'Ouverture automatique indisponible. Saisissez votre mot de passe.':'Mot de passe incorrect ou profil local indisponible.')
    return
  }finally{
    if(ticket===generation){
      connection=undefined
      $('cancel-login').hidden=true
      progress()
      working(false)
    }
  }
  const trustFile=action==='manual' ? $('local-diag-trust')?.files?.[0] : undefined
  await signIn(config,password,{local:profile,automatic:action==='auto',consent,trustFile,silent,guard},true).then(()=>{
    if($('local-diag')) $('local-diag').hidden=true
    if($('local-rebaseline')) $('local-rebaseline').hidden=true
    if($('local-retry')) $('local-retry').hidden=true
    if($('local-diag-trust')) $('local-diag-trust').value=''
  },()=>{})
}
$('local-login').onsubmit=e=>{e.preventDefault();void unlockLocal('manual')}
$('move-local').onclick=()=>void unlockLocal('move')
$('edit-local').onclick=()=>void unlockLocal('edit')
if($('local-retry')){
  $('local-retry').onclick=()=>void unlockLocal('manual')
}
if($('local-rebaseline-backup')){
  $('local-rebaseline-backup').onclick=async()=>{
    const profile=selected()
    if(!profile) return
    try{
      const text=await exportWebProfile(profile)
      saveBackup(new Blob([text],{type:'application/json'}),'GUUU-profil-avant-rebaseline-'+new Date().toISOString().slice(0,10)+'.json')
      progress('Copie du profil actuel téléchargée.')
    }catch{
      error('Export direct du profil indisponible sur ce lanceur. Conservez une copie séparée avant de continuer.')
    }
  }
}
if($('local-rebaseline-ack') && $('local-rebaseline-apply')){
  $('local-rebaseline-ack').onchange=()=>{
    $('local-rebaseline-apply').disabled=!$('local-rebaseline-ack').checked
  }
  $('local-rebaseline-apply').onclick=async()=>{
    const row=selected(), ticket=generation
    if(!row || busy || !$('local-rebaseline-ack').checked || !$('local-password').reportValidity()) return
    const password=$('local-password').value
    $('local-password').value=''
    working(true); error(); progress('Établissement d’une nouvelle référence v2…')
    try{
      const config=await unlockProfile(row.id,password,row.generation,row)
      const nextAnchor=await rebaselineJournalAnchor(config,password,{
        profileId:row.id,reference:config.reference,
        onProgress:msg=>{ if(ticket===generation) progress(msg) }
      })
      await replaceProfileAnchor(row.id,password,row.generation,nextAnchor,row)
      if($('local-diag-result')) $('local-diag-result').textContent='Nouvelle référence v2 enregistrée ('+nextAnchor.count+' événements). Vous pouvez maintenant vous connecter.'
      if($('local-rebaseline')) $('local-rebaseline').hidden=true
      if($('local-retry')) $('local-retry').hidden=false
    }catch(reason){
      error(reason instanceof VaultError || reason instanceof S3Error ? reason.message : 'Échec de la mise à jour du repère.')
    }finally{
      if(ticket===generation){ progress(); working(false) }
    }
  }
}
async function clearLegacy(){
  await keyring('clear')
  legacy=undefined
}
$('legacy-clear').onclick=async()=>{
  if(!confirm('Supprimer l’ancienne connexion Linux du trousseau ?')) return
  try{await clearLegacy();wipe();progress('Ancienne connexion supprimée.')}
  catch{error('Suppression non confirmée. Vérifiez votre trousseau.')}
}
$('legacy-load').onclick=async()=>{
  if(!confirm('Convertir les accès Linux après une nouvelle connexion réussie et supprimer l’ancienne entrée contenant le mot de passe ?')) return
  const ticket=generation
  working(true)
  try{
    const config=normalizeStorage(await keyring('lookup'))
    if(ticket!==generation) return
    manual()
    legacy=config
    for(const field of ['url','region','username','accessKey','secretKey']) $(field).value=config[field]
    $('url').dispatchEvent(new Event('input'))
    $('remember-direct').checked=true
    $('remember-direct').onchange()
  }catch{error('Ancienne connexion indisponible. Vérifiez le trousseau.')}
  finally{if(ticket===generation) working(false)}
}
async function enableAuto(profile,session,password){
  if(!keyring || autoReason() || session.locked || session.access!=='owner') throw new Error()
  await flushProfile(session)
  session.signal.throwIfAborted()
  if(!(profile.auto && profile.suspended)) await authorizeAuto(profile,session)
  try{
    session.signal.throwIfAborted()
    await keyring('savePassword',{...passwordRef(profile),password})
    session.signal.throwIfAborted()
    await setAuto(profile.id,true,false,profile.generation)
    session.signal.throwIfAborted()
    profile.suspended=false
  }catch(reason){
    await disableAuto(profile)
    throw reason
  }
}
$('silent-setting').onchange=async()=>{
  const profile=localSessions.get(current)
  if(!profile || busy) return resetSetting()
  if($('silent-setting').checked){
    $('auto-enabled').checked=true
    return $('auto-enabled').onchange()
  }
  try{
    await autoLogin.revoke()
    resetSetting()
    $('auto-feedback').textContent='Connexion automatique désactivée. Supprimez séparément le mot de passe dans le gestionnaire.'
  }catch{error('Révocation non confirmée. Vérifiez le stockage du navigateur.')}
}
$('auto-enabled').onchange=async()=>{
  const profile=localSessions.get(current)
  if(!profile || busy || (!keyring && !browserEnabled())) return
  if($('auto-enabled').checked){
    $('auto-feedback').textContent=''
    $('auto-confirm-form').hidden=false
    $('auto-password').focus()
    return
  }
  if(!profile.auto && !profile.suspended){resetSetting();return}
  const ticket=generation
  working(true)
  try{
    await disableAuto(profile)
    if(ticket!==generation) return
    resetSetting()
    $('auto-feedback').textContent='Mot de passe retiré. Identifiants conservés.'
    error()
  }catch{
    if(ticket!==generation) return
    resetSetting()
    error('Suppression non confirmée. Vérifiez votre trousseau et réessayez.')
  }finally{if(ticket===generation) working(false)}
}
$('auto-cancel').onclick=resetSetting
$('auto-confirm-form').onsubmit=async event=>{
  event.preventDefault()
  const session=current, profile=localSessions.get(session), ticket=generation
  const password=$('auto-password').value
  $('auto-password').value=''
  if(!profile || busy || (!keyring && !browserEnabled()) || !$('auto-enabled').checked || $('auto-confirm-form').hidden) return
  working(true)
  error()
  try{
    const config=await unlockProfile(profile.id,password,profile.generation)
    if(ticket!==generation || current!==session || session.locked || config.url!==session.coordinates.url ||
      config.fingerprint!==await session.localFingerprint()) throw new Error()
    let message
    if(browserEnabled()) message=await requestBrowserSave(profile,session,password,ticket,undefined,$('silent-setting').checked)
    else{
      await enableAuto(profile,session,password)
      message='Mot de passe sauvegardé dans le trousseau Linux.'
    }
    if(ticket!==generation) return
    resetSetting()
    $('auto-feedback').textContent=message
  }catch{
    if(ticket!==generation) return
    resetSetting()
    $('auto-feedback').textContent=webClient?'Enregistrement non confirmé. Vérifiez le mot de passe du coffre.':'Enregistrement non confirmé. Vérifiez le mot de passe et le trousseau Linux.'
  }finally{if(ticket===generation) working(false)}
}
setupLogin()
$('url').addEventListener('bucket-host-accepted',()=>{
  clearImported()
  // Keep the identity check for an explicit profile move or rotation.
  legacy=undefined
  error()
})
for(const field of ['recovery-reference','recovery-key']) $(field).onclick=()=>$(field).select()
$('discover-vaults').onclick=async()=>{
  if(busy || !$('existing-vault').open || $('mode').value==='create') return
  const result=$('vault-discovery'), select=$('vault-results')
  const ticket=++generation
  let config
  try{config=loginConfig({discover:true})}
  catch(reason){result.textContent=reason.message;return}
  connection=new AbortController()
  const {signal}=connection
  clearDiscovery()
  working(true)
  error()
  $('cancel-login').hidden=false
  result.textContent='Recherche des préfixes…'
  try{
    const prefixes=await discoverVaults(config,{signal})
    if(ticket!==generation || signal.aborted) return
    if(!prefixes.length){
      result.textContent='Aucun coffre reconnu. Vérifiez l’espace de stockage ou indiquez le préfixe exact.'
      return
    }
    const unique=prefixes.length===1
    if(!unique) select.add(new Option('Choisissez un coffre',''))
    for(const prefix of prefixes) select.add(new Option(prefix,prefix))
    select.parentElement.hidden=unique
    $('vault-reference').value=unique?prefixes[0]:''
    result.textContent=unique?'Un coffre trouvé. Vérifiez le préfixe.':prefixes.length+' coffres trouvés. Choisissez le vôtre.'
  }catch{
    if(ticket===generation) clearCredentials()
    if(ticket===generation) result.textContent='Liste indisponible. Vérifiez vos accès ou saisissez le préfixe exact.'
  }finally{
    if(ticket===generation){
      if(signal.aborted){clearCredentials();result.textContent='Recherche annulée.'}
      connection=undefined
      $('cancel-login').hidden=true
      working(false)
    }
  }
}
$('connect').disabled=false
$('login').addEventListener('invalid',()=>maskPassword(),true)
$('cancel-login').onclick=()=>connection?.abort()
document.addEventListener('portable-clear',()=>{
  wipe()
  error()
  progress()
  $('join-result').textContent=$('verify-result').textContent=''
})
$('clear-access').onclick=()=>{
  document.dispatchEvent(new Event('portable-clear'))
  $('url').focus()
}
function clearProfiles(){
  $('account-profiles').open=false
  if($('change-password-panel')){
    $('change-password-panel').open=false
    $('change-password-form')?.reset()
    if($('cp-status')) $('cp-status').textContent=''
  }
  $('profile-form').hidden=true
  $('profile-form').reset()
  $('profile-source').replaceChildren()
  $('profile-preview').textContent=''
  $('profile-list').replaceChildren()
  $('profile-save').disabled=true
}
function coordinatesText({username,url,region,reference}){
  return [username,url,region,reference].filter(Boolean).join(' · ')
}
function profileSources(){
  const source=$('profile-source')
  source.replaceChildren(new Option('Choisir un compte',''))
  for(const [id,{session}] of accounts){
    if(session!==current && session.access==='owner') source.add(new Option(coordinatesText(session.coordinates),id))
  }
  source.value=''
  $('profile-form').hidden=source.length<2
  $('profile-hint').hidden=source.length>=2
}
function updateProfileForm(){
  const other=accounts.get($('profile-source').value)?.session
  const allowed=other && other!==current
  $('profile-preview').textContent=allowed?coordinatesText(other.coordinates):''
  $('profile-save').disabled=!allowed || !$('profile-label').value.trim()
}
$('profile-source').onchange=updateProfileForm
$('profile-label').oninput=updateProfileForm
$('profile-form').onsubmit=event=>{
  event.preventDefault()
  const other=accounts.get($('profile-source').value)?.session
  const label=$('profile-label').value.trim()
  if(!other || other===current || !label || busy) return
  void run(async session=>{
    await session.saveProfile(other,label)
    if(session!==current) return
    $('profile-form').reset()
    updateProfileForm()
  },'Coordonnées enregistrées dans le compte actif.')
}
function renderProfiles(){
  const session=current
  const list=$('profile-list')
  list.replaceChildren()
  if(session.access!=='owner') return
  for(const {id,...value} of session.profiles){
    const {label}=value
    const row=text('article','','profile-item')
    const openProfile=button('Préremplir',()=>{
      if(busy || current!==session || !canLeaveDrive()) return
      progress()
      error()
      showLogin()
      try {
        prefillProfile(value)
        $('url').dispatchEvent(new Event('input'))
      }
      catch { error('Coordonnées invalides. Saisissez les informations manuellement.') }
    },'profile-open')
    const remove=button('Retirer',()=>{
      if(busy || current!==session) return
      void run(s=>s.removeProfile(id),'Coordonnées retirées du carnet synchronisé.')
    },'profile-remove')
    openProfile.setAttribute('aria-label','Préremplir la connexion · '+label)
    remove.setAttribute('aria-label','Retirer du carnet · '+label)
    const actions=text('div','','actions')
    actions.append(openProfile,remove)
    row.append(text('strong',label),text('small',coordinatesText(value)),actions)
    list.append(row)
  }
  if(!list.childElementCount) list.append(text('small','Aucune coordonnée enregistrée.'))
}
// Only the unbundled loopback fixture can opt in. No account or session
// accessor is exposed to the entry point, even on the fixture page.
let driveLab,driveLabStarted=false
function driveLabPage(){
  return location.protocol==='http:' && location.hostname==='127.0.0.1' &&
    Number(location.port)>0 && location.href===location.origin+'/drive-lab.html' &&
    import.meta.url===location.origin+'/app.js' &&
    Array.from(document.scripts).some(script=>script.type==='module' &&
      script.src===location.origin+'/lab.js' &&
      script.dataset.driveLab==='v1')
}
export async function installDriveLab(){
  const refuse=()=>{throw Error('Laboratoire Drive indisponible.')}
  if(driveLabStarted || !driveLabPage()) refuse()
  driveLabStarted=true
  const [{editCopy,closePanel,mountTeam},{eligible}]=await Promise.all([
    import('./documents/drive-panel.js'),import('./documents/drive-copy.js')
  ])
  if(!driveLabPage()) refuse()
  const owners=new WeakSet()
  function synthetic(session){
    if(!driveLabPage() || session?.access!=='owner' || session.locked!==false) return false
    const {coordinates,version}=session
    return (version===1 || version===2) && coordinates?.region==='eu-west-1' &&
      typeof coordinates.url==='string' &&
      /^https:\/\/lab([12])-[a-f0-9]{16}\.s3\.example\.invalid$/.exec(coordinates.url)?.[1]===String(version) &&
      coordinates.username==='Démo v'+version
  }
  function registered(session){
    return owners.has(session) && synthetic(session) && accounts.get(session.connectionId)?.session===session
  }
  let unmount
  driveLab={
    closePanel(){
      unmount?.()
      unmount=undefined
      closePanel()
    },
    attach(session){
      if(!registered(session))return
      unmount=mountTeam('v'+session.version,()=>current===session && registered(session) && !$('drive').hidden)
    },
    append(row,entry,session){
      if(!registered(session) || !eligible(session,entry)) return
      const active=()=>current===session && registered(session) && !$('drive').hidden
      row.append(button('Éditer une copie',()=>{
        if(active()) return editCopy(session,entry,active,()=>{if(active()) render()})
      },'edit-copy'))
    }
  }
  return Object.freeze({
    register(session,label){
      if(!synthetic(session) || label!==session.coordinates.username ||
        !session.connectionId || owners.has(session) || accounts.has(session.connectionId)) refuse()
      registerSession(session,label)
      owners.add(session)
    },
    activate(session){
      if(!registered(session)) refuse()
      activate(session)
    }
  })
}

function clearDrive(){
  driveLab?.closePanel()
  for(const name of ['sample','reconnect']){
    clearTimeout(taskDismissals.get(name))
    taskDismissals.delete(name)
    tasks.get(name)?.abort()
    $(name+'-task').hidden=true
    $(name+'-stop').onclick=null
    $(name+'-status').textContent=''
  }
  tasks.clear()
  $('sample-result').textContent=''
  $('purge-artwork-status').textContent=''
  $('sample-start').disabled=false
  views.clear()
  backStack.length=0
  $('account-tools').open=false
  $('transfers').open=false
  markDestination('files')
  for(const id of ['account-name','storage-provider','session-count','platform-name','app-version']) $(id).textContent=''
  for(const panel of document.querySelectorAll('.account-category[open]')) panel.open=false
  $('trash-result').textContent=''
  $('trash-help').hidden=true
  resetSetting()
  clearOwnerTools()
  $('windows-export').hidden=true
  $('account-wait').textContent=''
  $('refresh').removeAttribute('aria-busy')
  closePasteLink()
  closeOrigin()
  stopHandoff()
  $('pair-advanced').open=false
  $('pair-advanced').hidden=$('pair-start').hidden=true
  closeLink()
  clearGuest()
  $('manage-links').hidden=$('share-playlist').hidden=true
  $('share-playlist').onclick=null
  clearClipboard()
  singleDownload?.abort()
  singleDownload=null
  downloadStatus.textContent=''

  pickerGeneration++
  resetSelection()
  $('transfers').hidden=true
  $('transfer-list').replaceChildren()
  fileTarget?.cancel()
  $('import-feedback').textContent=''
  $('import-alternative').hidden=true
  $('join-form').reset()
  $('join-controls').open=$('share-controls').open=false
  $('join-result').textContent=$('access-role').textContent=''
  $('approve-target').replaceChildren()
  $('approve-controls').hidden=true
  pageKey=''
  pageOffset=0
  $('vault-controls').open=false
  resetVault()
  $('audit-controls').open=false
  resetAudit()
  clearAuditResult()
  clearBackupForms()
  $('backup-controls').open=$('verify-controls').open=false
  $('backup-result').textContent=$('verify-result').textContent=''
  for(const url of backupUrls) URL.revokeObjectURL(url)
  backupUrls.clear()
  clearProfiles()
  selectedTags.clear()
  $('tag-options').replaceChildren()
  $('tag-filters').hidden=true
  $('sync-status').textContent=''
  releaseImages()
  playlist=''
  resetPlaylist()
  $('settings').open=false
  $('preferences').reset()
  expandImport(false)
  $('playlists').replaceChildren()
  $('migrate').hidden=true
  void closeViewer().catch(()=>{})
  for(const id of ['search','folder-name','files','folders']) $(id).value=''
  for(const id of ['entries','heading','crumbs','count','account']) $(id).replaceChildren()
  $('folder-dialog').close()
  parent=''
}
function showLogin(keepDraft=false){
  clearDrive()
  wipe(keepDraft)
  $('refresh').hidden=$('drive').hidden=true
  $('access').hidden=false
  transferNotice()
  $('back').hidden=!current
  $('windows-import').hidden=!(windowsLauncher || webPortability) || !!current
  localView(false)
}
function registerSession(session,label){
  const id=session.connectionId
  accounts.set(id,{session,label})
  session.signal.addEventListener('abort',()=>{
    if(!session.revoked || accounts.get(id)?.session!==session) return
    if(current===session) lock()
    else {
      accounts.delete(id)
      lockSession(session)
      for(const option of Array.from($('account').options)) if(option.value===id) option.remove()
      if(current){
        configureAccess()
        if(current.access==='owner') profileSources()
      }
    }
    error('Accès refusé. Ce compte a été verrouillé. Les copies déjà téléchargées restent accessibles sur les appareils qui les détiennent.')
  },{once:true})
}
function activate(session,folderId){
  $('opening-report').hidden=true
  $('opening-values').textContent=''
  clearDrive()
  releaseCatalog()
  current=session
  const localId=localSessions.get(session)?.id
  useLinkProfile(localId)
  if(localId && routeStorage && session.access==='owner') session.bindShareStore(localId,routeStorage)
  $('account-name').textContent=session.label
  $('storage-provider').textContent=session.coordinates?new URL(session.coordinates.url).hostname:'Non disponible'
  $('session-count').textContent='Sessions ouvertes dans cette fenêtre · '+accounts.size
  $('platform-name').textContent=windowsLauncher?'Windows':androidProfiles?'Android':nativeKeyring?'Linux':
    matchMedia('(display-mode: standalone)').matches?'Application Web installée':'Web'
  $('app-version').textContent=document.querySelector('meta[name="guuu-version"]')?.content || '· Version non disponible'
  localView(false)
  $('windows-export').hidden=!(windowsLauncher || webPortability) || !localSessions.has(session)
  resetSetting()
  updateLinks()
  showQueue(session)
  $('refresh').hidden=$('drive').hidden=false
  transferNotice()
  $('access').hidden=true
  for(const [id,account] of accounts) $('account').add(new Option(account.label,id))
  $('account').value=current.connectionId
  driveLab?.attach(session)
  configureAccess()
  if(session.access==='owner') profileSources()
  applyPreferences()
  renderProfiles()
  let start
  if(!folderId && session.access!=='inbox'){
    start=document.documentElement.dataset.start
    if(!start) try{start=localStorage.getItem('guuu:default-view')}catch{}
  }
  if(start==='home' || start==='media') markDestination(start)
  navigate(start==='home'?'Récents':start==='media'?'Médias':undefined,folderId)
  document.dispatchEvent(new CustomEvent('portable-active',{detail:session}))
  // The owner can receive shared metadata without opening Media or scanning.
  if(!mediaLoading && catalogEnabled.checked && session.access==='owner' && session.openMediaCatalog)
    void catalogAction()
  else if(!mediaLoading && catalogEnabled.checked && session.access!=='inbox' && session.openResumeStore)
    void restoreSearches(session)
  $('migrate').disabled=session.access!=='owner'
  if(session.access!=='owner') $('migrate').hidden=true
}
function lock(all=false,keepDraft=false){
  discardWaiting()
  $('opening-values').textContent=''
  $('opening-report').hidden=true
  received.length=0
  generation++
  connection?.abort()
  connection=undefined
  $('cancel-login').hidden=true
  working(false)
  clearDrive()
  pending?.lock()
  pending=undefined
  closeAcknowledgement?.()
  $('recovery').close()
  wipe(keepDraft)
  if(all) {
    for(const {session} of accounts.values()) lockSession(session)
    accounts.clear()
  } else if(current) {
    lockSession(current)
    accounts.delete(current.connectionId)
  }
  releaseCatalog()
  current=undefined
  useLinkProfile()
  theme(systemTheme.matches)
  progress()
  error()
  if(accounts.size) activate(accounts.values().next().value.session)
  else showLogin(keepDraft)
}
const lockChannel=webClient && typeof BroadcastChannel==='function'?new BroadcastChannel('guuu-local-lock-v1'):null
lockChannel?.addEventListener('message',({data})=>{
  if(data?.all) lock(true)
  else if(data?.id){
    for(const [id,{session}] of accounts){
      if(localSessions.get(session)?.id!==data.id) continue
      if(current===session) lock(false)
      else{lockSession(session);accounts.delete(id)}
    }
  }
})
window.addEventListener('storage',event=>{
  if(!webClient || (event.key!==consentKey && event.key!==null)) return
  const profile=localSessions.get(current)
  if(event.key===null) lock(true)
  else if(profile && !autoLogin.isEnabledFor(profile)){
    try{if(JSON.parse(event.oldValue)?.profileId===profile.id) lock(false)}catch{}
  }
  if(!current && !busy) void refreshLocal()
})
window.addEventListener('pagehide',()=>{
  lock(true,!windowsLauncher)
  windowsProfiles?.clear()
  // Browsers may freeze the live document in the back/forward cache.
  $('kit-form').reset()
  for(const field of document.querySelectorAll('input[type=password]')) field.value=''
})
window.addEventListener('pageshow',event=>{
  if(event.persisted && !current && !busy && !linkReceived && !location.hash && !location.search){
    // A history traversal is never a new, automatic unlock.
    void refreshLocal(false)
  }
})
const systemTransferWarning='Des transferts déjà confiés au système peuvent continuer. Vérifiez les téléchargements et notifications de votre appareil.'
function transferNotice(){
  const notice=$('system-transfers')
  notice.hidden=!current || $('drive').hidden || !(androidProfiles || windowsLauncher || keyring || queues.get(current)?.jobs.some(job=>job.execute))
  notice.textContent=notice.hidden?'':'Après verrouillage ou déconnexion, vérifiez les transferts déjà confiés au système. Ils peuvent continuer.'
}
async function explicitLock(all,disconnect=false,resume){
  // A standalone guest or detached player can outlive the Drive panel.
  if(!current){
    if(all) lock(true)
    return
  }
  if(!all && $('drive').hidden) return
  tasks.get('reconnect')?.abort()
  const ticket=++generation, closing=current
  const profile=localSessions.get(current)
  let failed=false, stale=false
  const sessions=all?[...accounts.values()].map(account=>account.session):[current]
  $('drive').hidden=true
  transferNotice()
  working(true)
  clearDrive()
  for(const session of sessions) queues.get(session)?.close()
  const flush=Promise.allSettled(sessions.filter(s=>s && localSessions.has(s)).map(s=>flushProfile(s)))
  // Stop the session as soon as the local journal checkpoint has settled,
  // even when a native password prompt keeps the keyring operation pending.
  const closed=flush.then(results=>{
    for(const session of sessions) lockSession(session)
    return results
  })
  if(all || profile) lockChannel?.postMessage({all,id:profile?.id})
  if(webClient && (all || autoLogin.matches(profile))){
    try{
      if(disconnect) await autoLogin.revoke()
      else autoLogin.markLocked(all?undefined:profile)
    }catch{failed=true}
  }
  if(keyring){
    const blocked=new Set()
    async function suspend(row){
      if(!row?.auto || blocked.has(row.generation)) return
      await keyring('suspendPassword',passwordRef(row))
      blocked.add(row.generation)
    }
    // Revoke the native authorization before touching the possibly locked keyring.
    for(const row of [profile,...catalog]){
      if(!all && row!==profile) continue
      try{await suspend(row)}catch{failed=true}
    }
    try{
      const rows=await listProfiles()
      for(const row of rows){
        if(!all && (row.id!==profile?.id || row.generation!==profile.generation)) continue
        if(disconnect && (row.auto || row.suspended)){
          try{await disableAuto(row)}catch{failed=true}
        }else if(row.auto){
          try{await suspend(row)}catch{failed=true}
          try{await setAuto(row.id,true,true,row.generation)}
          catch{failed=true}
        }
      }
    }catch{failed=true}
  }
  stale=(await closed).some(result=>result.status==='rejected')
  if(ticket!==generation || current!==closing) return
  const accepted=resume && waiting===resume && !stale && !failed
  lock(all)
  if(accepted && !current) return generation
  if(!current) await refreshLocal()
  progress((disconnect?'Session fermée. ':'Compte verrouillé. ')+systemTransferWarning)
  if(stale) error('Verrouillé. Le dernier repère de l’historique des modifications n’a pas pu être enregistré.')
  if(failed) error('Suspension non confirmée. Vérifiez le secret dans le trousseau avant de relancer GUUU.')
}
$('lock-all').onclick=()=>explicitLock(true)
$('lock').onclick=()=>explicitLock(false)
$('disconnect').onclick=()=>explicitLock(false,true)
$('back').onclick=()=>{error();wipe();activate(current)}
// Folder transfers stay attached to their own account. The other actions below
// depend on controls that clearDrive would tear down during an account change.
function canLeaveDrive(){
  const wait=$('account-wait')
  if(clipboard?.controller || singleDownload || queues.get(current)?.jobs.some(job=>job.execute && job.label.startsWith('Archive ZIP'))){
    wait.textContent='Attendez la fin de l’opération ou annulez-la avant de changer de compte.'
  }else if(document.querySelector('dialog.guuu-viewer.mini[open]')){
    wait.textContent='Fermez le mini-lecteur avant de changer de compte.'
  }else{
    wait.textContent=''
    return true
  }
  wait.scrollIntoView({block:'nearest'})
  return false
}
$('add').onclick=()=>{
  if(busy || !canLeaveDrive()) return
  error()
  progress()
  showLogin()
}
$('account').onchange=()=>{
  const target=accounts.get($('account').value)?.session
  if(!current) return
  if(!target || target.locked || busy || !canLeaveDrive()){
    $('account').value=current.connectionId
    return
  }
  error()
  progress()
  activate(target)
}

async function run(action,success='',backupMode=''){
  const offline=backupMode==='verify'
  if((!current && !offline) || busy) return
  const result=backupMode ? $(offline?'verify-result':'backup-result') : null
  const ticket=++generation
  working(true)
  error()
  progress('Opération en cours…')
  try {
    const report=message=>{
      if(ticket!==generation){
        if(result) throw new DOMException('Interrompu','AbortError')
        return
      }
      progress(message)
      if(result) result.textContent=message
    }
    const completed=await action(offline?null:current,report)
    if(ticket===generation) report(result?completed:success)
  } catch (reason) {
    if(ticket===generation) {
      progress()
      if(result){
        result.textContent=reason instanceof BackupError || (reason instanceof VaultError || reason instanceof S3Error) ? reason.message : 'Opération impossible. Vérifiez la sauvegarde et le mot de passe.'
        error(result.textContent)
      } else error((reason instanceof ShareError || reason instanceof VaultError || reason instanceof S3Error) ? reason.message : 'Opération impossible. Vérifiez les droits et la connexion, puis actualisez avant de réessayer.')
    }
  } finally {
    if(ticket===generation){
      working(false)
      if(!offline){
        renderProfiles()
        render()
      }
    }
  }
}
// Only three content views per active session. Store IDs, never entries or
// credentials. render() rechecks folder, selection and pagination on return.
const views=new Map(), backStack=[]
const destination=()=>$('drive').dataset.destination
const libraryTop=document.createElement('button')
libraryTop.type='button'
libraryTop.className='mc-brand-link'
libraryTop.setAttribute('aria-label','GUUU · Haut de la médiathèque')
libraryTop.onclick=()=>{
  window.scrollTo(0,0)
  $('catalog-home').querySelector('.mc-summary:not([hidden]) button,button:not([hidden])')?.focus({preventScroll:true})
}
document.querySelector('.top .brand')?.append(libraryTop)
const toolsView=name=>name==='settings' || name==='shares'
function sectionDestination(label){
  if(['Favoris','Récents','Reprendre','Historique'].includes(label)) return 'home'
  if(['Médias','Images','Musique','Vidéos','Liste'].includes(label)) return 'media'
  return 'files'
}
function contextualControls(name){
  const owner=current?.access==='owner'
  $('sections').hidden=toolsView(name)
  for(const node of $('sections').children){
    node.hidden=sectionDestination(node.textContent)!==name || (node.id==='trash-section' && !owner)
  }
  $('playlists').closest('.lists').hidden=name!=='media'
  $('account-tools').hidden=!toolsView(name)
  for(const panel of $('account-tools').querySelectorAll('.account-category')){
    const restricted=['category-media','category-appearance','category-backup','category-storage','category-advanced'].includes(panel.id)
    panel.hidden=(name==='shares' && panel.id!=='category-shares') || (restricted && !owner)
  }
  $('preferences').hidden=!owner || name==='shares'
}
function markDestination(name){
  // The shares destination hides settings without closing the outer details.
  if(destination()==='settings' && name!=='settings') abandonSettings($('account-tools'))
  contextualControls(name)
  $('drive').dataset.destination=name
  for(const node of $('destinations').querySelectorAll('[data-destination]')){
    if(node.dataset.destination===name) node.setAttribute('aria-current','page')
    else node.removeAttribute('aria-current')
  }
  $('destination-back').hidden=!backStack.length
  document.querySelector('.workspace').hidden=toolsView(name)
}
function rememberView(){
  const name=destination()
  if(toolsView(name)) return
  views.set(name,{section,parent,playlist,selecting,pageKey,pageOffset,
    ids:[...selection],tags:[...selectedTags],search:$('search').value,
    filter:$('filter').value,scroll:window.scrollY})
}
function visitDestination(name,back=false){
  if(!available() || migrationActive()) return
  const previous=destination()
  if(previous==='shares' && name==='settings') $('category-shares').open=false
  if(previous===name && name==='media'){
    navigate('Médias')
    $('heading').focus()
    return
  }
  if(previous!==name){
    rememberView()
    if(!back){
      if(backStack.length===12) backStack.shift()
      backStack.push(previous)
    }
  }
  markDestination(name)
  if(toolsView(name)){
    releaseImages()
    $('entries').replaceChildren()
    $('account-tools').open=true
    const panel=name==='shares'?$('category-shares'):$('account-tools')
    panel.open=true
    const summary=panel.querySelector('summary')
    summary.focus({preventScroll:true})
    summary.scrollIntoView({block:'start'})
    return
  }
  $('account-tools').open=false
  const state=views.get(name)
  if(previous!==name){
    resetSelection()
    if(state){
      ({section,parent,playlist,selecting,pageKey,pageOffset}=state)
      selectedTags.clear()
      for(const tag of state.tags) selectedTags.add(tag)
      for(const id of state.ids) selection.add(id)
      $('search').value=state.search
      $('filter').value=state.filter
      $('trash-result').textContent=''
      expandImport(false)
      render()
    }else navigate(name==='home'?'Récents':name==='media'?'Médias':undefined)
  }
  $('heading').focus({preventScroll:true})
  if(previous!==name && state) window.scrollTo(0,state.scroll)
  else $('heading').scrollIntoView({block:'nearest'})
}
$('destinations').onclick=event=>{
  const node=event.target.closest('button[data-destination]')
  if(node) visitDestination(node.dataset.destination)
}
$('destination-back').onclick=()=>{
  if(available() && backStack.length && !migrationActive()) visitDestination(backStack.pop(),true)
}
$('account-tools').addEventListener('toggle',()=>{
  if(!$('account-tools').open && toolsView(destination())) $('destination-back').click()
})
$('destinations').onkeydown=event=>{
  const nodes=[...$('destinations').querySelectorAll('button[data-destination]')]
  const i=nodes.indexOf(event.target)
  if(i<0) return
  const next={ArrowLeft:i-1,ArrowUp:i-1,ArrowRight:i+1,ArrowDown:i+1,Home:0,End:nodes.length-1}[event.key]
  if(!Number.isInteger(next)) return
  event.preventDefault()
  nodes[(next+nodes.length)%nodes.length].focus()
}
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape' || event.defaultPrevented || event.isComposing || event.repeat ||
    !toolsView(destination()) || document.querySelector('dialog[open]') ||
    event.target.closest?.('input,select,textarea,[contenteditable]')) return
  if(available() && backStack.length && !migrationActive()){
    event.preventDefault()
    $('destination-back').click()
  }
})
function navigate(next=sections[0],id='',list=''){
  if(next===trashSection && current.access!=='owner') return
  const name=sectionDestination(next)
  if(destination()!==name){
    if(toolsView(destination())) $('account-tools').open=false
    rememberView()
    markDestination(name)
  }
  if((section===trashSection)!==(next===trashSection)) resetSelection()
  $('trash-result').textContent=''
  expandImport(false)
  playlist=list
  selectedTags.clear()
  section=next
  parent=id
  $('search').value=''
  $('filter').value=''
  render()
}
const selectedTags=new Set()
$('tag-reset').onclick=()=>{
  selectedTags.clear()
  render()
  $('tag-options').querySelector('button')?.focus()
}
function renderTags(entries,tagsIndex){
  const available=new Set(tagsIndex)
  if(!tagsIndex) for(const entry of entries) for(const tag of entry.tags||[]) available.add(tag)
  for(const tag of selectedTags) if(!available.has(tag)) selectedTags.delete(tag)
  $('tag-filters').hidden=!available.size
  $('tag-reset').disabled=!selectedTags.size
  const options=$('tag-options')
  const tags=[...available].sort((a,b)=>byName.compare(a,b))
  // Keep the focused button and scroll position across searches and syncs.
  if(options.children.length!==tags.length || tags.some((tag,i)=>options.children[i].textContent!==tag)){
    const choices=document.createDocumentFragment()
    for(const tag of tags) choices.append(button(tag,()=>{
      if(selectedTags.has(tag)) selectedTags.delete(tag)
      else selectedTags.add(tag)
      render()
    },'tag-filter'))
    options.replaceChildren(choices)
  }
  for(const item of options.children) item.setAttribute('aria-pressed',String(selectedTags.has(item.textContent)))
}
function durationLabel(value){
  const seconds=Math.floor(value)
  const pad=n=>String(n).padStart(2,'0')
  const minutes=Math.floor(seconds/60)
  return (minutes>=60?Math.floor(minutes/60)+':'+pad(minutes%60):minutes)+':'+pad(seconds%60)
}
function describeMedia(node,entry){
  const {duration,width,height}=entry.media || {}
  const info=text('small','','media-info')
  const timed=Number.isFinite(duration) && duration>0
  if(timed) info.append(text('span','Durée '+durationLabel(duration),'media-duration'))
  if(Number.isInteger(width) && width>0 && Number.isInteger(height) && height>0){
    const short=Math.min(width,height)
    const quality=short>=2160?'UHD':short>=1440?'QHD':short>=1080?'Full HD':short>=720?'HD':'SD'
    info.append(text('span',quality+' · '+width+' × '+height+' px','media-resolution'))
  }
  if(timed && entry.size>0){
    const kbps=entry.size*8/duration/1000
    const rate=kbps>=1000?(kbps/1000).toLocaleString('fr-FR',{maximumFractionDigits:2})+' Mbit/s':
      kbps.toLocaleString('fr-FR',{maximumFractionDigits:1})+' kbit/s'
    info.append(text('span','Débit moyen estimé '+rate,'media-bitrate'))
  }
  if(entry.resume>0) info.append(text('span','Reprise à '+durationLabel(entry.resume),'resume-position'))
  if(info.childElementCount) node.append(info)
  if(entry.tags?.length){
    const chips=text('small','','tag-chips')
    for(const tag of new Set(entry.tags)) chips.append(text('span',tag,'tag-chip'))
    node.append(chips)
  }
}
const sorts=new Map()
let pageKey='',pageOffset=0, rowWindow
const rowIds=new WeakMap()
const entryDate=new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'medium'})
function displayDate(value){
  return Number.isFinite(value) && Math.abs(value)<=8640000000000000?entryDate.format(value):'Date inconnue'
}
const byName=new Intl.Collator('fr',{numeric:true})
let mediaCenter, mediaLoading, mediaIndex, mediaRevision, mediaStatus
let mediaGeneration=0
function catalogIndex(session){
  if(current!==session||session.locked||!catalogEnabled.checked) return
  if(!mediaIndex||mediaRevision!==session.revision){
    mediaIndex=session.catalogIndex?.()??new Map(session.view().entries.map(e=>[e.id,e]))
    mediaRevision=session.revision
  }
  return mediaIndex
}
const transferText=document.createTextNode('Transferts')
const mediaTransfer=text('span','','catalog-transfer')
mediaTransfer.id='catalog-transfer'
const mediaMeter=document.createElement('progress')
mediaMeter.id='catalog-meter'
mediaMeter.setAttribute('aria-label','Progression de la médiathèque')
mediaTransfer.hidden=mediaMeter.hidden=true
$('transfer-summary').replaceChildren(transferText,mediaTransfer,mediaMeter)
let progressState
const retiredRuns=new Map()
function mediaProgress(state,refresh=true){
  if(state?.runId&&retiredRuns.has(state.runId)){
    if((state.attempt??0)<=retiredRuns.get(state.runId)) return
    retiredRuns.delete(state.runId)
  }
  const view=state&&progressState(state,mediaStatus)
  if(state&&!view) return
  if(!state) retiredRuns.clear()
  else if(mediaStatus?.runId&&state.runId!==mediaStatus.runId){
    retiredRuns.set(mediaStatus.runId,mediaStatus.attempt??0)
    if(retiredRuns.size>128) retiredRuns.delete(retiredRuns.keys().next().value)
  }
  mediaStatus=state&&{...state,active:view.active}
  mediaTransfer.hidden=!state
  mediaTransfer.toggleAttribute('data-complete',!!view?.complete)
  mediaTransfer.textContent=view?' · '+view.summary:''
  mediaMeter.hidden=!(view?.active||view?.complete)
  mediaMeter.max=100
  if(view?.complete) mediaMeter.value=100
  else mediaMeter.removeAttribute('value')
  if(view) mediaMeter.setAttribute('aria-valuetext',view.summary)
  else mediaMeter.removeAttribute('aria-valuetext')
  if(refresh&&current) showQueue(current)
}
const catalogEnabled=$('catalog-enable')
try{catalogEnabled.checked=localStorage.getItem('guuu:catalog-disabled')!=='1'}catch{}
$('catalog-turn-on').onclick=()=>{
  catalogEnabled.checked=true
  catalogEnabled.onchange()
}
$('catalog-files').onclick=()=>visitDestination('files')
catalogEnabled.onchange=()=>{
  try{localStorage.setItem('guuu:catalog-disabled',catalogEnabled.checked?'0':'1')}catch{}
  if(!catalogEnabled.checked) releaseCatalog()
  else if(current?.access==='owner') void catalogAction()
  if(current) render()
}
function releaseCatalog(){
  mediaGeneration++
  mediaCenter?.close()
  if(mediaStatus) mediaProgress(null,false)
  mediaCenter=mediaLoading=mediaIndex=undefined
  for(const id of ['catalog-home','catalog-progress']){
    $(id).replaceChildren()
    $(id).hidden=true
  }
}
async function restoreSearches(session){
  let store
  try{
    store=await session.openResumeStore()
    const pending=await store.load()
    if(session===current && !session.locked && !mediaLoading && catalogEnabled.checked &&
      pending.some(item=>item.status==='running'||item.status==='waiting')) await catalogAction()
  }catch{
    // An unreadable outbox cannot grant consent. Opening Media reports the error.
  }finally{store?.close()}
}
async function catalogAction(roots){
  const session=current
  if(!catalogEnabled.checked || !session || session.access==='inbox') return
  const epoch=mediaGeneration
  try{
    mediaLoading??=Promise.all([import('./catalog-ui.js'),import('./catalog-summary.js')]).then(async ([{mount},summary])=>{
      progressState=summary.progressState
      if(epoch!==mediaGeneration || !catalogEnabled.checked || session!==current || session.locked) return
      mediaCenter=mount(session,{
        center:()=>centers.has(section)?section:'',
        async localArt(entry,valid){
          if(!valid()) return
          if(entry.thumbnail){
            if(!thumbnails.has(session)) thumbnails.set(session,thumbnailQueue(session))
            return thumbnails.get(session)(entry.id,valid)
          }
          if(category(entry)==='Musique'){
            const {artwork}=await import('./artwork.js')
            if(valid()) return artwork(session,entry,{signal:session.signal,cacheOnly:true,embeddedOnly:true})
          }
        },
        index:()=>epoch===mediaGeneration?catalogIndex(session):undefined,
        mediaProgress:state=>{
          if(epoch===mediaGeneration&&current===session&&!session.locked) mediaProgress(state)
        },
        show:()=>visitDestination('media'),
        files:()=>visitDestination('files'),
        reveal:entry=>{
          visitDestination('files')
          resetSelection()
          navigate(undefined,entry.parent)
          const page=[...$('entries').children].find(row=>rowIds.get(row)===entry.id)
          if(page) page.querySelector('.open')?.focus()
          else { $('search').value=entry.name; render() }
        },
        play:(entries,selected=entries[0])=>run(s=>preview(s,selected,entries)),
        playlist:entries=>addToPlaylist(entries[0],entries),
        report:()=>error('Médiathèque indisponible. Vos fichiers restent accessibles.')
      })
      await mediaCenter.load()
    })
    await mediaLoading
    if(epoch===mediaGeneration && session===current && !session.locked && roots!==undefined){
      await mediaCenter.start(roots)
      if(epoch===mediaGeneration && current===session && !session.locked && renderedRevision!==session.revision) render()
    }
  }catch{
    if(epoch===mediaGeneration && current===session){
      releaseCatalog()
      error('Médiathèque indisponible. Vos fichiers restent accessibles.')
    }
  }
}
// Preserve the entry being read, not a stale absolute pixel offset. Only
// inspect the current window (40/150 rows), never the complete Drive.
let renderedRevision
function driveAnchor(){
  const root=$('entries')
  if(root.hidden||!root.childElementCount) return
  const rows=Array.from(root.querySelectorAll('.entry'))
  const bounds=rows.map(node=>node.getBoundingClientRect())
  const i=bounds.findIndex(rect=>rect.bottom>0&&rect.top<innerHeight)
  if(i<0) return
  const heights=new Map(), expanded=new Set(), mounted=new Set()
  for(let n=0;n<rows.length;n++){
    const id=rowIds.get(rows[n])
    if(bounds[n].height>0) heights.set(id,bounds[n].height)
    if(rows[n].hasAttribute('data-mounted')) mounted.add(id)
    if(rows[n].hasAttribute('data-expanded')) expanded.add(id)
  }
  return {id:rowIds.get(rows[i]),top:bounds[i].top,heights,expanded,mounted}
}
function render(){
  const anchor=current.revision!==renderedRevision?driveAnchor():null
  renderedRevision=current.revision
  releaseImages()
  viewer?.reconcileViewer(current)
  if(parent && current.hasEntry && !current.hasEntry(parent)) parent=''
  const trash=section===trashSection && current.access==='owner'
  $('trash-help').hidden=!trash
  $('search').placeholder=trash?'Rechercher dans la corbeille':'Rechercher dans Drive'
  $('search').setAttribute('aria-label',trash?'Rechercher dans la corbeille':'Rechercher dans tout le compte')
  let mediaOnly=(section==='Médias'||centers.has(section)) && current.access!=='inbox'
  if(mediaOnly) $('search').value=''
  const query=normalize($('search').value.trim())
  // Selection can span folders and needs all descendants for playback/export.
  const folderView=!query && !selecting && section===sections[0] && current.folderView?.(parent)
  const results=!trash && query && !selecting && current.searchView?.(query,parent)
  const data=folderView || results || current.view()
  const {playlists:lists,history:played}=data
  const entries=trash?current.trash:data.entries
  if(playlist && !lists.some(item=>item.name===playlist)){ playlist=''; section='Médias' }
  const activeList=lists.find(item=>item.name===playlist)
  const order=new Map((activeList?.ids || []).map((id,i)=>[id,i]))
  const history=new Map()
  for(const item of played) history.set(item.id, Math.max(item.at,history.get(item.id)||0))
  const local=!query && section===sections[0]
  mediaOnly=(section==='Médias'||centers.has(section)) && current.access!=='inbox'
  $('catalog-home').hidden=!mediaOnly || !catalogEnabled.checked
  $('catalog-off').hidden=!mediaOnly || catalogEnabled.checked
  $('search').parentElement.hidden=mediaOnly
  $('count').closest('.toolbar').hidden=mediaOnly
  $('entries').hidden=mediaOnly
  $('catalog-start').hidden=!catalogEnabled.checked || !local || selecting || current.access==='inbox'
  $('catalog-start').onclick=()=>catalogAction(parent?[parent]:null)
  if(!$('catalog-home').hidden) void catalogAction()
  if(mediaOnly) $('tag-filters').hidden=true
  else renderTags(entries,folderView?.tags || results?.tags)
  const byId=new Map(entries.map(e=>[e.id,e]))
  if(mediaOnly){mediaIndex=byId;mediaRevision=current.revision}
  mediaCenter?.refresh()
  const locations=trash?new Map(data.entries.filter(item=>item.folder).map(item=>[item.id,item])):null
  const trail=folderView?.trail || []
  if(results) parent=results.parent
  else if(folderView) parent=folderView.parent
  else{
    if(!byId.has(parent)) parent=''
    let folder=byId.get(parent)
    while(folder && !trail.includes(folder)){ trail.unshift(folder);folder=byId.get(folder.parent) }
  }
  $('crumbs').replaceChildren()
  if(local && parent) {
    $('crumbs').append(button('Mon Drive',()=>navigate()))
    for(const e of trail.slice(0,-1)) $('crumbs').append(' / ',button(e.name,()=>navigate(undefined,e.id)))
  }
  $('heading').textContent=trash?trashSection:query?'Résultats du compte':local && parent?trail.at(-1).name:section
  const viewingList=!query && !!activeList
  const sort=$('sort')
  sort.hidden=viewingList
  const scope=trash?section:query?'search':section
  sort.value=sorts.get(scope) || defaultSort(scope)
  sort.onchange=()=>{sorts.set(scope,sort.value);render()}
  $('share-playlist').hidden=!viewingList || !canShare() || !order.size
  $('share-playlist').onclick=()=>shareSelection([...order.keys()].filter(id=>byId.has(id)),playlist)
  if(viewingList) $('heading').textContent=playlist
  $('playlists').replaceChildren()
  if(!lists.length) $('playlists').append(text('small','Choisissez « + Liste » sur un fichier pour commencer.'))
  for(const item of lists){
    const link=button(item.name,()=>navigate('Liste','',item.name))
    link.setAttribute('aria-pressed',String(viewingList && item.name===playlist))
    $('playlists').append(link)
  }
  $('imports').hidden=!local || current.access==='reader'
  $('import-return').hidden=mediaOnly || local || current.access==='reader'
  $('return-folder').onclick=()=>{
    if(!available()) return
    navigate(sections[0],parent)
    expandImport(true)
    $('upload-files').focus()
  }
  renderClipboard()
  for(const node of $('sections').children) node.setAttribute('aria-pressed',String((trash || !query) && node.textContent===section))
  if(mediaOnly){
    // Keep the authorized media index, but never materialize a second Drive list.
    $('entries').replaceChildren()
    $('selection').hidden=true
    $('clipboard').hidden=true
    return
  }
  const kindFilter=$('filter').value
  const visible=entries.filter(e=>{
    for(const tag of selectedTags) if(!e.tags?.includes(tag)) return false
    const kind=category(e)
    if(kindFilter && kindFilter!==kind) return false
    if(results) return true
    if(query) return normalize([e.name,...(e.tags||[])].join(' ')).includes(query)
    if(trash) return true
    if(viewingList) return order.has(e.id)
    if(section==='Médias') return ['Images','Musique','Vidéos'].includes(kind)
    if(section==='Historique') return history.has(e.id)
    if(local) return e.parent===parent
    if(section==='Favoris') return e.favorite
    if(section==='Récents') return !e.folder
    if(section==='Reprendre') return !e.folder && e.resume>0
    return kind===section
  }).sort(viewingList?(a,b)=>order.get(a.id)-order.get(b.id):compareEntries(sort.value,history))
  $('count').textContent=visible.length+' élément'+(visible.length===1?'':'s')
  // Keep the number of controls mounted on small screens bounded.
  const limit=matchMedia('(max-width: 640px)').matches ? 40 : 150
  const key=JSON.stringify([current.connectionId,parent,section,playlist,query,sort.value,$('filter').value,[...selectedTags]])
  configureSelection(visible,byId)
  let pin=key===pageKey&&anchor
  if(pin){
    const at=visible.findIndex(e=>e.id===pin.id)
    if(at<0) pin=null
    else if(at<pageOffset||at>=pageOffset+limit) pageOffset=Math.floor(at/limit)*limit
  }
  if(key!==pageKey || pageOffset>=visible.length) pageOffset=0
  pageKey=key
  function showPage(offset){
    const root=$('entries')
    const active=document.activeElement
    const focusedId=rowIds.get(active?.closest?.('.entry'))
    pageOffset=offset
    releaseImages()
    const rows=document.createDocumentFragment()
    const page=visible.slice(offset,offset+limit)
    rowWindow=entryWindow(root,page.length>24 && !trash && !selecting && current.access!=='inbox',current.signal)
    let restoreFocus, pinnedRow
    for(const e of page){
      const row=text('article','','entry')
      rowIds.set(row,e.id)
      if(pin){
        if(e.id===pin.id) pinnedRow=row
        if(pin.expanded.has(e.id)) row.setAttribute('data-expanded','')
        if(pin.heights.has(e.id)) row.style.minHeight=pin.heights.get(e.id)+'px'
      }
      if(e.id===focusedId) restoreFocus=row
      if(selecting) {
        const input=document.createElement('input')
        input.type='checkbox'
        input.className='select-entry'
        input.setAttribute('aria-label','Sélectionner '+e.name)
        input.checked=selection.has(e.id)
        input.onchange=()=>{
          if(input.checked) selection.add(e.id)
          else selection.delete(e.id)
          selectionStatus(visible)
        }
        row.append(input)
      }
      if(trash){
        const label=text('div',e.name,'trash-label')
        const path=['Mon Drive']
        for(let folder=locations.get(e.parent);folder;folder=locations.get(folder.parent)) path.splice(1,0,folder.name)
        label.append(text('small',path.join(' / ')),text('small',trashSummary(e)))
        row.append(label)
        if(!selecting){
          const restore=button('Restaurer',()=>changeTrash(true,[e.id]),'restore-entry')
          restore.setAttribute('aria-label','Restaurer · '+e.name)
          row.append(restore)
        }
        rows.append(row)
        continue
      }
      const openEntry=button(e.name,()=>e.folder?navigate(undefined,e.id):run(s=>preview(s,e,visible)),'open')
      openEntry.prepend(text('small',e.folder?'':e.name.split('.').pop().slice(0,4).toUpperCase(),'badge'))
      if(e.folder) openEntry.firstElementChild.classList.add('folder')
      const details=[e.folder?'Dossier':size(e.size),displayDate(e.modified)]
      const children=e.folder?folderView?.childCounts?.get(e.id):undefined
      if(children!==undefined) details[0]=children+' élément'+(children===1?'':'s')
      if($('catalog-home').hidden && !e.folder && current.access!=='inbox'){
        if(category(e)==='Musique') audioBadge(openEntry.firstElementChild,e)
        else if(e.thumbnail) thumbnail(openEntry.firstElementChild,e.id)
      }
      if(!viewingList && history.has(e.id) && (section==='Historique'||sort.value.startsWith('played'))) details.push('Lu le '+displayDate(history.get(e.id)))
      openEntry.append(text('small',details.join(' · ')))
      describeMedia(openEntry,e)
      if(!e.folder && current.access==='inbox') openEntry.disabled=true
      row.append(openEntry)
      if(!selecting && current.access!=='inbox') rowWindow.add(row,()=>{
        if(current.access==='owner'){
          driveLab?.append(row,e,current)
          const star=button(e.favorite?'★':'☆',()=>run(s=>s.favorite(e.id,!e.favorite)),'favorite')
          star.setAttribute('aria-label','Favori · '+e.name)
          star.setAttribute('aria-pressed',String(!!e.favorite))
          row.append(star)
          for(const [mode,label,cls] of [['copy','Copier','copy-entry'],['move','Couper','cut-entry']]){
            const action=button(label,()=>preparePaste(mode,[e.id]),cls)
            action.disabled=!!clipboard?.controller
            row.append(action)
          }
          if(!e.folder){
            row.append(button('+ Liste',()=>addToPlaylist(e),'playlist-add'))
            if(viewingList) row.append(button('Retirer de la liste',()=>run(s=>s.playlist(activeList.name,e.id,false),'Retiré de la liste.'),'playlist-remove'))
          }
          row.append(button('Étiquettes',()=>{
            const value=prompt('Étiquettes séparées par des virgules',(e.tags||[]).join(', '))
            if(value!==null) void run(s=>s.tags(e.id,[...new Set(value.split(',').map(t=>t.trim()).filter(Boolean))]))
          },'tags'))
          if(!e.folder && isOwnerInbox()) {
            const accept=button('Approuver',()=>approveFile(e.id),'approve')
            accept.disabled=!$('approve-target').value
            row.append(accept)
          }
        }
        if(!e.folder) row.append(button('Télécharger',()=>downloadOne(e),'download'))
        if(catalogEnabled.checked && (section===sections[0] || query)) row.append(button(e.folder?'Analyser ce dossier':'Analyser ce fichier',()=>catalogAction([e.id]),'catalog-entry'))
        const secondary=row.querySelector('button:not(.open,.favorite,.approve)')
        if(secondary){
          const more=button('⋯',()=>{
            more.setAttribute('aria-expanded',String(row.toggleAttribute('data-expanded')))
          },'more')
          more.setAttribute('aria-label','Actions · '+e.name)
          more.setAttribute('aria-expanded',String(row.hasAttribute('data-expanded')))
          row.insertBefore(more,secondary)
        }
      })
      rows.append(row)
    }
    if(!visible.length){
      const filtered=query || selectedTags.size || $('filter').value
      const message=current.access==='inbox'?'Dépôt seul. Vous pouvez envoyer des fichiers sans consulter le contenu du compte.':
        !navigator.onLine || $('sync-status').textContent || $('error').textContent?'Liste non confirmée. Vérifiez la connexion et les droits puis actualisez.':
        filtered?'Aucun résultat. Modifiez la recherche ou retirez les filtres.':
        trash?'La corbeille est vide.':local && current.access==='reader'?'Aucun fichier partagé ici.':
        local?'Cet espace est vide. Importez des fichiers ou créez un dossier.':'Aucun élément pour cette sélection.'
      rows.append(text('p',message,'empty'))
    }
    if(visible.length>limit){
      const navigation=text('nav','','actions')
      navigation.setAttribute('aria-label','Pages de fichiers')
      const change=next=>{
        showPage(next)
        root.querySelector('.entry :is(input,button):enabled')?.focus({preventScroll:true})
        $('count').scrollIntoView({block:'start'})
      }
      const previous=button('Précédent',()=>change(offset-limit))
      const next=button('Suivant',()=>change(offset+limit))
      previous.disabled=!offset
      next.disabled=offset+limit>=visible.length
      navigation.append(previous,text('span',(offset+1)+' – '+Math.min(offset+limit,visible.length)+' / '+visible.length),next)
      rows.append(navigation)
    }
    root.replaceChildren(rows)
    rowWindow.finish()
    if(restoreFocus){
      rowWindow.mount(restoreFocus)
      const same=[...restoreFocus.querySelectorAll('input,button')].find(node=>node.className===active.className)
      const target=same || restoreFocus.querySelector('input,button')
      target?.focus({preventScroll:true})
    }
    if(pinnedRow){
      for(const row of root.children) if(pin.mounted.has(rowIds.get(row))) rowWindow.mount(row)
      rowWindow.mount(pinnedRow)
      const top=pin.top
      const align=()=>{
        const delta=pinnedRow.getBoundingClientRect().top-top
        if(Math.abs(delta)>.5) window.scrollBy({top:delta,behavior:'instant'})
      }
      align()
      // The window observer may still add controls above the anchor. Allow
      // two frames to settle but never fight an ongoing user gesture.
      const controller=new AbortController()
      for(const name of ['wheel','touchmove','keydown','pointerdown'])
        window.addEventListener(name,()=>controller.abort(),{signal:controller.signal,passive:true})
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(!controller.signal.aborted&&pinnedRow.isConnected) align()
        controller.abort()
      }))
    }
    pin=null
    if(globalThis.guuuDiagnostics===true && root.hasAttribute('data-windowed')){
      const windowAtRender=rowWindow
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(windowAtRender===rowWindow) console.info('GUUU · lignes / lignes avec actions',page.length,root.querySelectorAll('[data-mounted]').length)
      }))
    }
  }
  showPage(pageOffset)
}
// Icons are decorative. Keep the section name as the accessible button label.
const paths=[
  'M3 5h7l3 3h8v12H3Z',
  'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
  'M12 3a9 9 0 1 0 .1 0 M12 7v5l4 2',
  'M5 4v16l12-8Z M20 4v16',
  'M3 5v5h5 M3 10a9 9 0 1 1 2 8 M12 7v5l3 2',
  'M3 4h18v16H3Z M3 17l6-6 4 4 3-3 5 5 M15 8h1',
  'M9 17V6l11-3v12 M9 17a3 3 0 1 1-3-3h3 M20 15a3 3 0 1 1-3-3h3',
  'M3 6h12v12H3Z M15 10l6-4v12l-6-4',
  'M5 3h9l5 5v13H5Z M14 3v6h5 M9 13h6 M9 17h4',
  'M4 4h6v6H4Z M14 4h6v6h-6Z M4 14h6v6H4Z M14 14h6v6h-6Z',
  'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7'
]
for(const [index,label] of sections.entries()) {
  const item=button(label,()=>{
    navigate(label)
    if(centers.has(label)) window.scrollTo(0,0)
  })
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=document.createElementNS(icon.namespaceURI,'path')
  path.setAttribute('d',paths[index])
  icon.setAttribute('viewBox','0 0 24 24')
  icon.setAttribute('aria-hidden','true')
  icon.append(path)
  item.prepend(icon)
  if(label==='Historique') item.id='history'
  if(label===trashSection){item.id='trash-section';item.hidden=true}
  $('sections').append(item)
}
$('filter').add(new Option('Tous les types',''))
for(const kind of ['Dossiers',...categories]) $('filter').add(new Option(kind,kind))
$('filter').onchange=render
$('search').oninput=render
const isPlaying=()=>!!viewer?.isPlaying?.()
function beginTask(name,session){
  const task=new AbortController()
  clearTimeout(taskDismissals.get(name))
  tasks.set(name,task)
  const status=$(name+'-status'), stop=$(name+'-stop')
  const active=()=>current===session && !session.locked && tasks.get(name)===task
  $(name+'-task').hidden=false
  stop.hidden=false
  stop.disabled=false
  stop.onclick=()=>{
    stop.disabled=true
    status.textContent=name==='reconnect'?'Arrêt demandé. La requête en cours peut encore se terminer.':'Arrêt demandé…'
    task.abort()
  }
  status.textContent='Préparation…'
  showQueue(session,true)
  return {
    signal:task.signal,
    report(message){if(active() && !task.signal.aborted) status.textContent=message},
    finish(message){
      if(!active()) return
      tasks.delete(name)
      status.textContent=message
      stop.onclick=null
      stop.hidden=true
      if(name==='sample'){
        $('sample-result').textContent=message
        $('sample-start').disabled=false
      }
      showQueue(session)
      taskDismissals.set(name,setTimeout(()=>{
        taskDismissals.delete(name)
        if(current!==session || tasks.has(name)) return
        $(name+'-task').hidden=true
        status.textContent=''
        showQueue(session)
      },6000))
    }
  }
}
$('sample-start').onclick=async()=>{
  const session=available()
  if(!session || session.access!=='owner' || tasks.size) return
  if(isPlaying() || queues.get(session)?.jobs.some(job=>job.state==='running')){
    $('sample-result').textContent='Attendez la fin de la lecture ou des transferts avant de lancer ce contrôle.'
    return
  }
  $('sample-start').disabled=true
  $('sample-result').textContent='Suivez la progression dans Transferts et tâches en haut de page.'
  const task=beginTask('sample',session)
  try{
    const {checkSample}=await import('./integrity.js')
    task.signal.throwIfAborted()
    const {checked,total,bytes,skipped}=await checkSample(session,task)
    task.signal.throwIfAborted()
    task.finish(skipped || 'Échantillon vérifié · '+checked+' / '+total+' · '+size(bytes)+' lus. Aucun fichier modifié.')
  }catch{
    task.finish(task.signal.aborted?'Contrôle interrompu. Aucun fichier modifié.':
      'Contrôle incomplet. Vérifiez la connexion et les droits, puis lancez une vérification complète. Aucun fichier modifié.')
  }
}
$('refresh').onclick=()=>run(async (s,report)=>{
  const task=beginTask('reconnect',s)
  const beforeRev=s.revision
  task.report('Actualisation différentielle…')
  $('refresh').setAttribute('aria-busy','true')
  try{
    const {reconnect}=await import('./reconnect.js')
    task.signal.throwIfAborted()
    await reconnect(s,{signal:task.signal,verifySources:false,report:message=>{task.report(message);report(message)}})
    task.signal.throwIfAborted()
    const added=Math.max(0,s.revision-beforeRev)
    const stamp=new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})
    const summary=added ? added+' ajout'+(added>1?'s':'')+' · '+stamp : 'À jour · '+stamp
    if(current===s){
      $('sync-status').textContent=summary
      applyPreferences()
    }
    task.finish(summary)
  }catch(reason){
    const message=task.signal.aborted?'Tentatives arrêtées. Vérifiez la liste avant de relancer l’actualisation.':
      'Actualisation interrompue. Vérifiez le réseau et vos accès.'
    task.finish(message)
    if(task.signal.aborted) throw new VaultError(message)
    throw reason
  }finally{
    if(current===s) $('refresh').removeAttribute('aria-busy')
  }
},'Liste actualisée.')
$('mkdir').onclick=()=>{ expandImport(false); $('folder-name').value=''; $('folder-dialog').showModal() }
$('cancel').onclick=()=>$('folder-dialog').close()
$('new-folder').onsubmit=event=>{
  event.preventDefault()
  const name=$('folder-name').value.trim()
  if(!name || current?.access==='reader') return
  $('folder-dialog').close()
  void run(s=>s.mkdir(parent,name),'Dossier créé.')
}
// A fresh input binds even late OS callbacks to the initiating request.
function pickInput(id,signal){
  return new Promise((resolve,reject)=>{
    const original=$(id), input=original.cloneNode()
    original.replaceWith(input)
    const finish=files=>{
      input.onchange=input.oncancel=null
      input.value=''
      signal.removeEventListener('abort',cancel)
      resolve(files)
    }
    const cancel=()=>finish(null)
    signal.addEventListener('abort',cancel,{once:true})
    input.oncancel=cancel
    input.onchange=()=>finish(input.files.length?{files:Array.from(input.files),directories:[]}:null)
    try{input.click()}catch(reason){reject(reason)}
  })
}
function confirmDirectory(plan,destination,native,signal){
  const dialog=$('import-review')
  $('import-root').textContent=plan.root
  $('import-destination').textContent=destination
  $('import-counts').textContent=number(plan.count,'fichier')+' · '+number(plan.folders,'dossier')+
    ' (racine comprise) · '+size(plan.bytes)
  $('import-empty').hidden=native
  return new Promise(resolve=>{
    const finish=accepted=>{
      signal.removeEventListener('abort',cancel)
      $('import-cancel').onclick=$('import-confirm').onclick=dialog.oncancel=null
      dialog.close()
      for(const id of ['import-root','import-destination','import-counts']) $(id).textContent=''
      resolve(accepted)
    }
    const cancel=()=>finish(false)
    signal.addEventListener('abort',cancel,{once:true})
    dialog.oncancel=event=>{event.preventDefault();cancel()}
    $('import-cancel').onclick=cancel
    $('import-confirm').onclick=()=>finish(true)
    dialog.showModal()
  })
}
async function pickImport(directory){
  const session=available()
  if(!session || fileTarget || session.access==='reader' || $('imports').hidden) return
  const folder=parent, ticket=generation
  const controller=new AbortController(), {signal}=controller
  const feedback=$('import-feedback')
  const request=fileTarget={cancel:()=>controller.abort()}
  const native=directory && typeof window.guuuPickDirectory==='function'
  const destination=()=>{
    const view=session.folderView(folder)
    if(view.parent!==folder) throw new VaultError('Le dossier de destination est introuvable.')
    return {
      label:[session.label,'Mon Drive',...view.trail.map(item=>item.name)].join(' / '),
      identity:JSON.stringify(view.trail.map(item=>[item.id,item.name]))
    }
  }
  let target
  const verifyTarget=()=>{
    if(target && target.identity!==destination().identity)
      throw new VaultError('Destination modifiée. Recommencez la sélection.')
  }
  const check=()=>{
    signal.throwIfAborted()
    if(fileTarget!==request || current!==session || generation!==ticket || session.locked ||
      session.access==='reader' || parent!==folder || $('imports').hidden || busy)
      throw new VaultError('Destination modifiée. Recommencez la sélection.')
  }
  const clear=()=>{
    if(fileTarget!==request) return
    fileTarget=null
    $('retry-picker').hidden=true
    $('retry-picker').onclick=null
    $('cancel-picker').hidden=true
    $('cancel-picker').onclick=null
    $('upload-files').disabled=$('upload-folder').disabled=false
  }
  signal.addEventListener('abort',clear,{once:true})
  session.signal.addEventListener('abort',request.cancel,{once:true,signal})
  let source,queued=false
  const release=()=>{
    controller.abort()
    source?.close?.()
  }
  try{
    $('import-alternative').hidden=true
    feedback.textContent=directory?'Sélection et vérification du dossier…':'Sélection des fichiers…'
    const selection=native?window.guuuPickDirectory({signal}):pickInput(directory?'folders':'files',signal)
    expandImport(false)
    $('upload-files').disabled=$('upload-folder').disabled=true
    $('retry-picker').hidden=native
    $('retry-picker').onclick=()=>{
      if(fileTarget!==request || !available()) return
      request.cancel()
      void pickImport(directory)
    }
    $('cancel-picker').hidden=false
    $('cancel-picker').onclick=()=>{
      feedback.textContent='Sélection annulée avant envoi.'
      request.cancel()
    }
    source=await selection
    check()
    feedback.textContent=''
    if(!source){feedback.textContent='Sélection annulée avant envoi.';return}
    const {files,directories}=source
    if(directory && (!Array.isArray(directories) || !Array.isArray(files)))
      throw new VaultError('Le sélecteur n’a pas fourni l’arborescence. Essayez le glisser-déposer.')
    let label=batchLabel('Import',files)
    if(directory){
      const plan=session.planDirectory(folder,files,directories)
      target=destination()
      if(!await confirmDirectory(plan,target.label,native,signal)){
        if(fileTarget===request) feedback.textContent='Import annulé avant envoi.'
        return
      }
      check()
      verifyTarget()
      label='Import · '+plan.root
    }
    // The queue owns the native handle until completion, including pauses.
    queueFor(session).enqueue(label,async(control,report)=>{
      if(native){
        control.signal.addEventListener('abort',request.cancel,{once:true,signal})
        signal.throwIfAborted()
        control.signal.throwIfAborted()
        await source.verify()
        signal.throwIfAborted()
        control.signal.throwIfAborted()
        session.signal.throwIfAborted()
      }
      verifyTarget()
      return session.upload(folder,files,report,directory?{...control,directories}:control)
    },release,{kind:'import'})
    queued=true
    clear()
    expandImport(true)
  }catch(reason){
    if(fileTarget!==request || signal.aborted) return
    $('import-alternative').hidden=!directory || reason?.name==='AbortError'
    feedback.textContent=reason instanceof VaultError || reason?.code==='guuu_directory'?reason.message:
      reason?.name==='AbortError'?'Sélection annulée avant envoi.':
      'Sélection impossible. Vérifiez les droits de lecture ou essayez le glisser-déposer.'
  }finally{
    if(!queued) release()
  }
}
$('upload-files').onclick=()=>pickImport(false)
$('upload-folder').onclick=()=>pickImport(true)
window.addEventListener('pagehide',()=>fileTarget?.cancel())
function theme(dark){
  document.documentElement.dataset.theme=dark?'dark':'light'
  $('theme').textContent=dark?'Thème clair':'Thème sombre'
}
const systemTheme=matchMedia('(prefers-color-scheme: dark)')
const keys=['theme','audio','subtitle']
export function applyPreferences(){
  const preferences=current?.preferences
  for(const key of keys) $('pref-'+key).value=preferences?.[key] || ''
  const mode=$('pref-theme').value
  theme(mode ? mode==='dark' : systemTheme.matches)
}
systemTheme.onchange=()=>{if(!current?.preferences?.theme) theme(systemTheme.matches)}
theme(systemTheme.matches)
$('theme').onclick=()=>{
  const dark=document.documentElement.dataset.theme!=='dark'
  if(current?.access!=='owner' || $('drive').hidden) return theme(dark)
  void run(async session=>{
    const mode=dark?'dark':'light'
    await session.preference('theme',mode)
    if(current===session){
      $('pref-theme').value=mode
      theme(dark)
    }
  })
}
$('preferences').onsubmit=event=>{
  event.preventDefault()
  const values=keys.map(key=>[key,$('pref-'+key).value.trim().toLowerCase()])
  void run(async session=>{
    for(const [key,value] of values){
      if(session!==current) return
      if(value!==(session.preferences?.[key] || '')) await session.preference(key,value)
    }
    if(session===current) applyPreferences()
  },'Préférences enregistrées.')
}
function expandImport(expand){
  $('import-options').hidden=!expand
  $('import-toggle').setAttribute('aria-expanded',String(expand))
}
$('import-toggle').onclick=()=>expandImport($('import-options').hidden)
let playlist='', targets=[]
function resetPlaylist(){
  targets=[]
  $('playlist-dialog').close()
  $('playlist-select').replaceChildren()
  $('playlist-name').value=''
  $('playlist-name').setCustomValidity('')
  $('playlist-file').textContent=''
}
function addToPlaylist(entry,items=[entry],skipped=0){
  resetPlaylist()
  targets=items.map(e=>e.id)
  $('playlist-file').textContent=(items.length===1 ? entry.name : items.length+' fichiers')+
    (skipped?' · Formats ignorés : '+skipped:'')
  const select=$('playlist-select')
  select.add(new Option('Créer une liste',''))
  for(const item of current.playlists || []){
    const option=new Option(item.name,item.name)
    const existing=new Set(item.ids)
    option.disabled=targets.every(id=>existing.has(id))
    select.add(option)
  }
  select.onchange()
  $('playlist-dialog').showModal()
  $('playlist-name').focus()
}
$('playlist-select').onchange=()=>{
  $('playlist-label').hidden=$('playlist-name').disabled=!!$('playlist-select').value
}
$('playlist-name').oninput=()=>$('playlist-name').setCustomValidity('')
$('playlist-cancel').onclick=resetPlaylist
$('playlist-form').onsubmit=event=>{
  event.preventDefault()
  const name=$('playlist-select').value || $('playlist-name').value.trim()
  if(!name || !targets.length) return
  const existing=new Set(current.playlists.find(item=>item.name===name)?.ids)
  const ids=targets.filter(id=>!existing.has(id))
  if(!$('playlist-select').value && current.playlists.some(item=>item.name===name.normalize('NFC'))){
    $('playlist-name').setCustomValidity('Cette liste existe déjà. Sélectionnez-la ou utilisez un autre nom.')
    $('playlist-name').reportValidity()
    return
  }
  resetPlaylist()
  void run(async(s,report)=>{
    for(const [index,id] of ids.entries()){
      if(ids.length>1) report('Ajout à la liste · '+(index+1)+' / '+ids.length)
      await s.playlist(name,id,true)
    }
  },ids.length===1?'Fichier ajouté à la liste.':ids.length+' fichiers ajoutés à la liste.')
}

$('purge-artwork').onclick=async()=>{
  const session=available(), status=$('purge-artwork-status')
  if(!session || session.access!=='owner' || !confirm('Vider les pochettes et les affiches en cache pour ce compte sur cet appareil ? Les fichiers originaux et les transferts resteront intacts.')) return
  if(current!==session || session.locked) return
  try{
    if(!await purgeArtwork(session)) throw new Error()
    if(session.openCatalogArt) await (await session.openCatalogArt()).purge()
    if(current!==session || session.locked) return
    status.textContent='Cache des pochettes vidé pour ce compte.'
  }catch{
    if(current===session && !session.locked) status.textContent='Nettoyage non confirmé. Vérifiez le stockage local.'
  }
}

import {thumbnailQueue} from './thumbs.js'
const thumbnails=new WeakMap()
let pageThumbnails
const imageUrls=new Set()
// The file list only reads existing artwork. Opening a track may populate it.
const audioEntries=new WeakMap()
let covers=new AbortController()
function audioBadge(badge,entry){
  audioEntries.set(badge,entry)
  badge.dataset.id=entry.id
  images.observe(badge)
}
document.addEventListener('guuu-artwork',event=>{
  if(!current || current.locked || $('drive').hidden) return
  for(const badge of $('entries').querySelectorAll('.badge')){
    if(audioEntries.get(badge)?.id===event.detail) images.observe(badge)
  }
})
async function cachedCover(session,entry,badge,signal){
  const {artwork}=await import('./artwork.js')
  if(signal.aborted || session.locked || !badge.isConnected || session!==current) return
  return artwork(session,entry,{signal,cacheOnly:true,onTags(tags){
    if(signal.aborted || session.locked || !badge.isConnected || session!==current) return
    const parent=badge.parentElement
    const value=[tags.title,tags.artist,tags.album,tags.year].filter(Boolean).join(' · ')
    if(!value) return
    const label=parent.querySelector('.track-tags') || text('small','','track-tags')
    label.textContent=value
    parent.append(label)
  }})
}
const images=new IntersectionObserver(events=>{
  for(const {target:badge,isIntersecting} of events){
    if(!isIntersecting || !badge.isConnected) continue
    images.unobserve(badge)
    const session=current
    const audio=audioEntries.get(badge), signal=covers.signal
    if(!session || session.locked) continue
    if(!audio){
      if(!thumbnails.has(session)) thumbnails.set(session,thumbnailQueue(session))
      pageThumbnails=thumbnails.get(session)
    }
    const task=audio?cachedCover(session,audio,badge,signal):
      pageThumbnails(badge.dataset.id,()=>badge.isConnected && current===session)
    void task.then(blob=>{
      if(!blob || signal.aborted || session.locked || current!==session || !badge.isConnected) return
      const url=URL.createObjectURL(blob)
      imageUrls.add(url)
      const image=new Image()
      image.onerror=()=>{if(imageUrls.delete(url)) URL.revokeObjectURL(url)}
      image.className=audio?'thumbnail artwork':'thumbnail'
      image.alt=''
      image.onload=()=>{
        if(signal.aborted || session.locked || !badge.isConnected || current!==session) return
        const old=badge.querySelector('img')?.src
        if(old && imageUrls.delete(old)) URL.revokeObjectURL(old)
        badge.replaceChildren(image)
      }
      image.src=url
    }).catch(()=>{}) // L’extension reste visible en cas d’échec de la miniature.
  }
},{rootMargin:navigator.connection?.saveData || navigator.connection?.type==='cellular' ? '0px' : '120px'})
function thumbnail(badge,id){
  badge.dataset.id=id
  images.observe(badge)
}
function releaseImages(){
  rowWindow?.stop()
  rowWindow=undefined
  covers.abort()
  covers=new AbortController()
  images.disconnect()
  pageThumbnails?.cancelQueued()
  pageThumbnails=undefined
  for(const url of imageUrls) URL.revokeObjectURL(url)
  imageUrls.clear()
}

import {installDrop,uploadDrop,TransferQueue} from './transfers.js'
import './android-files.js'
import {exportFiles,ExportError} from './export-files.js'
import {synchronize} from './sync.js'
function available() {
  if(!current || busy || $('drive').hidden || document.querySelector('dialog[open]:not(.mini)')) return
  return current
}
installDrop(document.querySelector('.workspace'),()=>!fileTarget && available() && !$('imports').hidden,
  roots=>{
    const folder=parent
    const session=current
    queueFor(session).enqueue(batchLabel('Import',roots),
      (control,report)=>uploadDrop(session,folder,roots,report,control),undefined,{kind:'import'})
  })
const syncHandle=synchronize(()=>!tasks.size && !isPlaying() && !$('settings').open && !$('category-media').open && !$('category-appearance').open && available(),()=>{
  applyPreferences()
  renderProfiles()
  render()
},message=>{
  const changed=$('sync-status').textContent!==message
  $('sync-status').textContent=message
  if(changed && available() && $('entries').querySelector('.empty')) render()
},{
  onState(label){
    const el=$('perf-index-status')
    if(el) el.textContent='État de synchronisation : '+label
  }
})

if($('perf-keep-index')){
  const prefKey='guuu-keep-local-index-v1'
  try { $('perf-keep-index').checked=localStorage.getItem(prefKey)!=='0' } catch { /* ignore */ }
  $('perf-keep-index').onchange=()=>{
    try { localStorage.setItem(prefKey,$('perf-keep-index').checked?'1':'0') } catch { /* ignore */ }
  }
}
if($('perf-sync-now')){
  $('perf-sync-now').onclick=()=>syncHandle.syncNow?.()
}
if($('perf-cast-devices')){
  $('perf-cast-devices').onclick=async()=>{
    const {openCastDialog}=await import('./viewer.js')
    openCastDialog({})
  }
}
if($('perf-clear-index')){
  $('perf-clear-index').onclick=async()=>{
    const s=available()
    if(!s) return
    try{
      await s.clearLocalIndex()
      if($('perf-index-status')) $('perf-index-status').textContent='Index local effacé (repère de sécurité et fichiers S3 conservés).'
    }catch{
      if($('perf-index-status')) $('perf-index-status').textContent='Impossible d’effacer l’index local.'
    }
  }
}
if($('change-password-form')){
  $('cp-use-recovery').onchange=()=>{
    const rec=$('cp-use-recovery').checked
    $('cp-current-label').textContent=rec?'Clé de récupération':'Mot de passe actuel'
    $('cp-current').autocomplete=rec?'off':'current-password'
  }
  $('cp-toggle').onclick=()=>{
    const show=$('cp-new').type==='password'
    for(const id of ['cp-current','cp-new','cp-confirm']) $(id).type=show?'text':'password'
    $('cp-toggle').setAttribute('aria-pressed',String(show))
    $('cp-toggle').textContent=show?'Masquer les mots de passe':'Afficher les mots de passe'
  }
  $('change-password-form').onsubmit=event=>{
    event.preventDefault()
    if(!current || current.access!=='owner' || busy) return
    const useRec=$('cp-use-recovery').checked
    const currentSecret=$('cp-current').value
    const nextPw=$('cp-new').value
    const confirmPw=$('cp-confirm').value
    $('change-password-form').reset()
    for(const id of ['cp-current','cp-new','cp-confirm']) $(id).type='password'
    $('cp-toggle').setAttribute('aria-pressed','false')
    $('cp-toggle').textContent='Afficher les mots de passe'
    $('cp-current-label').textContent='Mot de passe actuel'
    const statusEl=$('cp-status')
    if([...nextPw].length<12){ statusEl.textContent='Le nouveau mot de passe doit contenir au moins 12 caractères.'; return }
    if(nextPw!==confirmPw){ statusEl.textContent='Les nouveaux mots de passe diffèrent.'; return }
    statusEl.textContent='Vérification et préparation de la nouvelle enveloppe…'
    void run(async(session,report)=>{
      const result=await session.changePassword({
        currentPassword:useRec?undefined:currentSecret,
        recoveryKey:useRec?currentSecret:undefined,
        newPassword:nextPw,
        onRecovery:async key=>{
          report('Enregistrez la nouvelle clé de récupération avant bascule…')
          return acknowledge(key,session.reference,true)
        }
      })
      let localMsg='Mot de passe du coffre mis à jour sur S3.'
      const profile=localSessions.get(session)
      if(profile && rememberEnabled()){
        try{
          await rotateProfilePassword(profile,session,nextPw,result.fingerprint)
          if(keyring && profile.auto){
            try{
              await keyring('savePassword',{...passwordRef(profile),password:nextPw})
              await setAuto(profile.id,true,false,profile.generation)
              profile.suspended=false
              localMsg+=' Profil local et trousseau Linux mis à jour.'
            }catch{
              localMsg+=' Profil local mis à jour. Trousseau Linux non confirmé : reconnectez-vous manuellement pour le réactiver.'
            }
          }else{
            localMsg+=' Profil local mis à jour sur cet appareil.'
          }
        }catch{
          localMsg+=' Mise à jour du profil local échouée : verrouillez puis reconnectez cet appareil avec le nouveau mot de passe (sans répéter la rotation S3).'
        }
      }
      localMsg+=' Les autres appareils devront se reconnecter. Renouvelez votre kit de secours si nécessaire.'
      statusEl.textContent=localMsg
      return localMsg
    },'Mot de passe mis à jour.')
  }
}

const backupUrls=new Set()
for(const panel of document.querySelectorAll('.backup-panel:not(#vault-controls):not(#migration-controls)')){
  panel.ontoggle=()=>{
    if(!panel.open) for(const form of panel.querySelectorAll('form')) form.reset()
  }
}
// A signature only identifies the intended screen. Full validation remains mandatory.
async function guuuKind(file){
  const prefix=await file.slice(0,12).text()
  if(prefix.startsWith('GUUUARC1')) return 'backup'
  if(prefix.startsWith('GUUU-ACCESS\n')) return 'access'
  if(file.size>221 && file.size<=16384){
    if(prefix.startsWith('GUUUACC1')) return 'quick-file'
    if(prefix.startsWith('GUUUINV1')) return 'join-file'
  }
  if(isTrustFileHeader(prefix,file.size)) return 'audit-file'
  if(prefix.startsWith('{') && file.size<=maxProfileBytes){
    const raw=await file.text()
    const {type}=JSON.parse(raw)
    if(type==='GUUU-windows-profile-v1'){decodeProfile(raw);return 'import-windows-profile'}
    if(type==='GUUU-reference-v1'){await readReference(raw);return 'reference-file'}
    if(type==='GUUU-owner-kit-v1'){ownerKitEnvelope(raw);return 'kit-restore-file'}
  }
}
const fileRoutes={
  backup:['verify-file','Ce fichier est une sauvegarde. Vérifier hors ligne avant toute restauration.'],
  'quick-file':['quick-file','Activation ou réouverture · Vérifiez le kit avec sa phrase.'],
  'join-file':['join-file','Invitation historique · Les droits peuvent couvrir les ajouts futurs du compte.'],
  'audit-file':['audit-file','Repère de confiance · Comparer au coffre ouvert sans remplacer le repère.'],
  'import-windows-profile':['import-windows-profile','Profil chiffré · Vérifier par déverrouillage, sans ouverture automatique.'],
  'reference-file':['reference-file','Référence propriétaire · Vérifier l’identité du coffre.'],
  'kit-restore-file':['kit-restore-file','Kit de secours propriétaire · Vérifier avant toute restauration.']
}
function offerFile(kind,file,revision){
  const [id,message]=fileRoutes[kind]
  const target=$(id), action=$('route-file'), info=$('paste-preview')
  info.textContent=message
  if(id==='audit-file'?!canShare():current || !availableForLink()){
    info.textContent+=id==='audit-file'?' Ouvrez le coffre propriétaire cible.':' Utilisez ce fichier à l’accueil, comptes verrouillés.'
    return
  }
  if(target.disabled || target.parentElement.hidden || (id==='import-windows-profile' && !(windowsProfiles || webPortability))){
    info.textContent+=' Fonction indisponible ici. Utilisez un client compatible.'
    return
  }
  action.hidden=false
  action.onclick=()=>{
    if(revision!==pasteGeneration || busy || !accessImport || target.disabled) return
    if(target.files.length && !confirm('Remplacer le fichier déjà sélectionné ?')) return
    try{
      const data=new DataTransfer()
      data.items.add(file)
      target.files=data.files
    }catch{info.textContent+=' Choisissez à nouveau le fichier dans la rubrique correspondante.';return}
    closePasteLink()
    if(id==='audit-file'){
      if($('nav-settings').getAttribute('aria-current')!=='page') $('nav-settings').click()
    }else localView(false)
    for(let node=target.parentElement;node;node=node.parentElement) if(node.tagName==='DETAILS') node.open=true
    target.dispatchEvent(new Event('change',{bubbles:true}))
    target.focus()
  }
}
// Read only the packaged configuration, once. Missing or ambiguous means off.
const importFlags=document.head.querySelectorAll('meta[name="guuu-access-import"]')
const accessImport=importFlags.length===1 && importFlags[0].content==='enabled'
const accessPicker=$('paste-link-file')
accessPicker.disabled=accessPicker.parentElement.hidden=!accessImport
$('access-import-off').hidden=accessImport
if(!accessImport){
  for(const id of ['start-link','open-link-access','open-link-drive','paste-link-title']) $(id).textContent='Ouvrir un code ou un lien'
}
const accessHint=!accessImport?$('access-import-off').textContent:'Ce fichier contient un accès. Choisissez « Ouvrir un code, un lien ou un fichier » au lieu de la sauvegarde.'
function clearBackupForms(){
  for(const mode of ['backup','restore','verify']) $(mode+'-form').reset()
}
function saveBackup(blob,filename){
  const link=document.createElement('a')
  link.download=filename || 'GUUU-'+new Date().toISOString().slice(0,10)+'.guuu'
  const url=URL.createObjectURL(blob)
  backupUrls.add(url)
  link.href=url
  document.body.append(link)
  try { link.click() }
  finally {
    link.remove()
    setTimeout(()=>{
      if(backupUrls.delete(url)) URL.revokeObjectURL(url)
    },60000)
  }
}
for(const mode of ['backup','restore','verify']){
  const form=$(mode+'-form')
  const result=$(mode==='verify'?'verify-result':'backup-result')
  form.oninput=()=>{result.textContent=''}
  if(mode!=='backup'){
    const picker=$(mode+'-file')
    picker.onchange=async()=>{
      const file=picker.files[0]
      if(!file) return
      try{
        const kind=await guuuKind(file)
        if(picker.files[0]===file && kind==='access') result.textContent=accessHint
      }catch{
        if(picker.files[0]===file) result.textContent='Fichier illisible. Choisissez une sauvegarde accessible.'
      }
    }
  }
  form.onsubmit=event=>{
    event.preventDefault()
    if(busy) return
    const password=$(mode+'-password').value
    const matches=mode!=='backup' || password===$('backup-confirm').value
    const file=$(mode+'-file')?.files[0]
    clearBackupForms()
    error()
    progress()
    if([...password].length<12) {
      result.textContent='Le mot de passe de sauvegarde doit contenir au moins 12 caractères.'
      return
    }
    if(!matches) {
      result.textContent='Les mots de passe diffèrent. Saisissez-les à nouveau.'
      return
    }
    if(mode!=='backup' && !file) {
      result.textContent='Choisissez un fichier de sauvegarde .guuu.'
      return
    }
    result.textContent='Préparation…'
    void run(async (session,report)=>{
      if(mode==='backup'){
        const blob=await exportBackup(session,password,report)
        report('Préparation du téléchargement…')
        saveBackup(blob)
        return 'Téléchargement demandé. Vérifiez que le fichier .guuu a été enregistré.'
      }
      if(await guuuKind(file)==='access') throw new BackupError(accessHint)
      if(mode==='verify'){
        const {count,size:bytes}=await verifyBackup(file,password,report)
        return 'Sauvegarde vérifiée · '+count+' élément'+(count===1?'':'s')+' · '+size(bytes)
      }
      if(session.entries.length) throw new BackupError('Restauration refusée. Ouvrez un compte neuf et vide.')
      report('Vérification avant restauration…')
      await restoreBackup(session,file,password,report)
      report('Actualisation…')
      applyPreferences()
      navigate()
      return 'Restauration terminée.'
    },'',mode)
  }
}

function auditButtons(){
  const allowed=$('audit-consent').checked
  $('audit-repair').disabled=$('audit-check').disabled=$('audit-export').disabled=!allowed
  $('audit-verify').disabled=!allowed || !$('audit-file').files.length
}
function resetAudit(){
  $('audit-form').reset()
  auditButtons()
}
function clearAuditResult(){
  $('audit-progress').textContent=''
  $('audit-result').textContent=''
  delete $('audit-result').dataset.state
}
$('audit-form').onsubmit=event=>event.preventDefault()
$('audit-form').onchange=()=>{
  clearAuditResult()
  auditButtons()
}
$('audit-form').onreset=()=>queueMicrotask(auditButtons)
for(const mode of ['check','repair','export','verify']){
  $('audit-'+mode).onclick=()=>{
    if(!current || busy || !$('audit-consent').checked) return
    const file=mode==='verify' ? $('audit-file').files[0] : null
    if(mode==='verify' && !file) return
    resetAudit()
    clearAuditResult()
    void run(async (session,report)=>{
      const ticket=generation
      const update=message=>{
        if(ticket!==generation || current!==session || session.locked) throw new DOMException('Interrompu','AbortError')
        $('audit-progress').textContent=message
        report(message)
      }
      const result=$('audit-result')
      try {
        update('Préparation de la relecture intégrale…')
        const {events,files,bytes,added,blob}=await session.audit(mode==='repair'?'check':mode,file,update)
        if(mode==='repair'){
          update('Reconstruction de la liste…')
          await session.refresh(update,true)
        }
        if(ticket!==generation || current!==session || session.locked) return
        if(![events,files,bytes,...(mode==='verify'?[added]:[])].every(n=>Number.isSafeInteger(n) && n>=0)) throw new Error()
        let outcome=mode==='repair'?'Liste vérifiée et actualisée.':'Contrôle intégral terminé.'
        if(mode==='export'){
          if(!(blob instanceof Blob) || !blob.size) throw new Error()
          const stamp=new Date().toISOString().replace(/[:.]/g,'-')
          saveBackup(blob,'GUUU-'+stamp+'.guuutrust')
          outcome='Téléchargement du repère demandé. Vérifiez son enregistrement hors de l’espace de stockage avant de remplacer le précédent.'
        }
        if(mode==='verify') outcome='Repère vérifié. Événements ajoutés depuis le repère : '+added+'.'
        result.textContent=outcome+' '+events+' événements · '+files+' fichiers · '+size(bytes)
        $('audit-progress').textContent=''
        result.dataset.state='complete'
      } catch(reason) {
        if(ticket!==generation || current!==session) return
        const detail=reason instanceof VaultError || reason instanceof S3Error
          ? reason.message : 'Vérifiez la connexion, les droits et le repère choisi.'
        result.textContent='Contrôle non validé. '+detail+' Conservez votre dernier repère fiable.'
        $('audit-progress').textContent=''
        result.dataset.state='failed'
        throw reason
      }
    })
  }
}

const vaultModes={
  export:['Exporter','Le premier export fige le contenu. Pour reprendre, utilisez le même emplacement, nom et mot de passe. Pour un nouvel état, changez de nom. Sur S3, privilégiez un espace de stockage distinct du compte.'],
  verify:['Vérifier','Choisissez la sauvegarde à relire. La vérification est possible depuis un autre compte.'],
  restore:['Restaurer dans ce compte','Utilisez un compte neuf. Pour reprendre une restauration interrompue, gardez le même compte cible, le même emplacement, le même nom et le même mot de passe.']
}
function clearVaultResult(){
  $('vault-progress').textContent=$('vault-result').textContent=''
  delete $('vault-result').dataset.state
}
function clearVaultSecrets(){
  for(const id of ['accessKey','secretKey','password','confirm']) $('vault-'+id).value=''
}
function configureVault(){
  const local=$('vault-transport').value==='local'
  const mode=$('vault-mode').value
  $('vault-s3').disabled=$('vault-s3').hidden=local
  $('vault-confirm').disabled=$('vault-confirm-label').hidden=mode!=='export'
  $('vault-submit').textContent=vaultModes[mode][0]+(local?' · Choisir le dossier':' via S3')
  $('vault-help').textContent=vaultModes[mode][1]
}
function resetVault(){
  $('vault-form').reset()
  const supported=typeof window.showDirectoryPicker==='function' || !!window.guuuDirectory
  $('vault-transport').options[0].disabled=!supported
  $('vault-transport').value=supported?'local':'s3'
  $('vault-compatibility').hidden=supported
  configureVault()
  clearVaultResult()
}
resetVault()
$('vault-controls').ontoggle=()=>{
  if(!$('vault-controls').open) clearVaultSecrets()
}
$('vault-form').oninput=clearVaultResult
$('vault-mode').onchange=$('vault-transport').onchange=()=>{
  clearVaultSecrets()
  configureVault()
}
$('vault-form').onsubmit=event=>{
  event.preventDefault()
  if(current?.access!=='owner' || busy || $('drive').hidden) return
  const mode=$('vault-mode').value
  const local=$('vault-transport').value==='local'
  const rawName=$('vault-name').value
  const name=rawName.trim().normalize('NFC')
  const config={name}
  if(!local){
    for(const key of ['url','region','accessKey','secretKey']) config[key]=$('vault-'+key).value.trim()
  }
  const password=$('vault-password').value
  const confirmed=mode!=='export' || password===$('vault-confirm').value
  clearVaultSecrets()
  clearVaultResult()
  progress()
  error()
  const result=$('vault-result')
  const fail=message=>{
    result.dataset.state='failed'
    result.textContent=message
  }
  if(!name || name.length>120 || name==='.' || name==='..' || /[\/\\\p{Cc}]/u.test(rawName)){
    return fail('Utilisez un nom de 1 à 120 caractères sans barre oblique, barre inversée ni caractère de contrôle. Les noms « . » et « .. » sont interdits.')
  }
  if(!local){
    if(!/^https:\/\/[a-z0-9.-]+\/?$/i.test(config.url) || !config.accessKey || !config.secretKey){
      return fail('Renseignez l’origine HTTPS de l’espace de stockage et ses deux clés.')
    }
  }
  if([...password].length<12) return fail('Utilisez un mot de passe de sauvegarde de 12 caractères minimum.')
  if(!confirmed) return fail('Les mots de passe ne correspondent pas. Recommencez.')
  void run(async (session,report)=>{
    const ticket=generation
    const active=()=>ticket===generation && session===current && !session.locked
    const update=message=>{
      if(!active()) throw new DOMException('Interrompu','AbortError')
      $('vault-progress').textContent=message
      report(message)
    }
    let vault
    try {
      // run appelle cette action immédiatement, pendant le geste utilisateur.
      const store=local?await pickBackupStore(mode,name,session.signal):undefined
      if(!active()) return
      if(local && !store) throw new DOMException('Annulé','AbortError')
      update('Préparation de la sauvegarde…')
      vault=await import('./vault-backup.js')
      if(!active()) return
      const summary=await vault.transferBackup(mode,session,config,password,update,store)
      if(!active()) return
      if(mode==='restore'){
        applyPreferences()
        navigate()
      }
      result.dataset.state='complete'
      const label={export:'Export terminé',verify:'Sauvegarde vérifiée',restore:'Restauration terminée'}[mode]
      result.textContent=label+' · '+summary.count+' élément'+(summary.count===1?'':'s')+' · '+size(summary.size)
    } catch(reason){
      if(!active()) return
      if(reason?.name==='AbortError'){
        result.textContent='Opération annulée.'
        return
      }
      const safe=(vault && reason instanceof vault.VaultBackupError) || reason instanceof VaultError || reason instanceof S3Error
      fail(safe?reason.message:'Opération impossible. Vérifiez le nom, les accès et le mot de passe de sauvegarde.')
    }
  })
}

const accessLabels={owner:'Propriétaire',reader:'Lecture seule',inbox:'Dépôt seul'}
function isOwnerInbox(){
  return current?.access==='owner' && /^inbox-[a-f0-9]{64}$/.test(current.label)
}
function configureAccess(){
  const owner=current.access==='owner'
  contextualControls(destination())
  $('owner-tools').hidden=!owner || isOwnerInbox()
  $('owner-reference').value=owner?current.reference:''
  $('migration-controls').hidden=!owner || isOwnerInbox() || !migrationEnabled()
  $('migration-source').textContent=owner && current.coordinates?'Source · '+current.coordinates.url+' · '+current.reference:''
  $('access-role').textContent=accessLabels[current.access]
  for(const id of ['share-controls','settings','account-profiles','change-password-panel','vault-controls','backup-controls','audit-controls']) $(id).hidden=!owner
  if(isOwnerInbox()) $('share-controls').hidden=true
  $('approve-controls').hidden=!isOwnerInbox()
  if(isOwnerInbox()){
    const target=$('approve-target')
    target.add(new Option('Choisir un compte',''))
    for(const [id,{session,label}] of accounts){
      if(session!==current && session.access==='owner' && !/^inbox-[a-f0-9]{64}$/.test(session.label)) target.add(new Option(label,id))
    }
  }
}
$('approve-target').onchange=()=>{
  for(const node of document.querySelectorAll('.approve')) node.disabled=!$('approve-target').value
}
function approveFile(id){
  const destination=accounts.get($('approve-target').value)?.session
  if(!isOwnerInbox() || destination?.access!=='owner' || destination===current) return
  void run((source,report)=>approve(source,destination,id,report),'Dépôt copié à la racine du compte choisi.')
}
function registerGuest(session,url){
  const label=session.label+' · '+new URL(url).hostname+' · '+accessLabels[session.access]
  registerSession(session,label)
  $('account').add(new Option(label,session.connectionId))
}
$('share-temporary').onclick=()=>{
  if(!canShare() || !available() || migrationActive()) return
  visitDestination('files')
  if(section===trashSection) navigate()
  if(!selecting) $('select-files').click()
  $('select-files').focus()
}
function sharingFailure(reason){
  return reason instanceof ShareError || reason instanceof VaultError || reason instanceof S3Error
    ? reason.message : 'Partage impossible. Vérifiez les informations, les clés dédiées et les permissions.'
}
$('join-form').onsubmit=async event=>{
  event.preventDefault()
  const phrase=$('join-phrase').value
  const accessKey=$('join-accessKey').value.trim()
  const secretKey=$('join-secretKey').value.trim()
  $('join-phrase').value=$('join-accessKey').value=$('join-secretKey').value=''
  const consent=$('join-consent').checked
  $('join-consent').checked=false
  if(busy || $('access').hidden) return
  const expected=receivedAccess('join')
  const result=$('join-result')
  const retry=' Ressaisissez les clés dédiées et la phrase, puis confirmez votre accord.'
  if(expected && !$('join-verified').checked){
    result.textContent='Confirmez cette origine et ce compte.'+retry
    return
  }
  const file=expected?.blob || $('join-file').files[0]
  const url=$('join-url').value.trim()
  if(!consent || !file || [...phrase].length<12 || !accessKey || !secretKey || !/^https:\/\/[a-zA-Z0-9.-]+\/?$/.test(url)){
    result.textContent='Vérifiez le fichier, la phrase, les clés dédiées, l’origine HTTPS sans chemin et votre accord.'+retry
    return
  }
  const ticket=++generation
  working(true)
  result.textContent='Vérification de l’invitation…'
  error()
  progress()
  let sessions=[]
  try {
    const ready=prepareViewer()
    sessions=await join(file,phrase,{url,accessKey,secretKey,expected})
    await ready
    if(ticket!==generation) return
    const ids=new Set(sessions.map(session=>session.connectionId))
    if(!sessions.length || ids.size!==sessions.length || sessions.some(session=>accounts.has(session.connectionId))){
      result.textContent='Un compte est déjà ouvert. Verrouillez-le avant de rejoindre cette invitation.'+retry
      return
    }
    for(const session of sessions) registerGuest(session,url)
    wipe()
    activate(sessions[0])
    sessions=[]
  } catch(reason){
    if(ticket===generation) result.textContent=sharingFailure(reason)+retry
  } finally {
    for(const session of sessions){
      if(accounts.get(session.connectionId)?.session===session) accounts.delete(session.connectionId)
      lockSession(session)
    }
    if(ticket===generation) working(false)
  }
}

// Keep file handles and selections scoped to the session that opened the picker.
const queues=new WeakMap()
const transferStates={
  queued:'En attente',running:'En cours',paused:'En pause',cancelling:'Annulation…',
  complete:'Terminé',failed:'Échec',cancelled:'Annulé'
}
$('client-diagnostic').ontoggle=()=>{
  const ua=navigator.userAgent
  const browser=/Edg/.test(ua)?'Edge':/Firefox|FxiOS/.test(ua)?'Firefox':/Chrome|CriOS/.test(ua)?'Chrome ou Chromium':/Safari/.test(ua)?'Safari':'Autre navigateur'
  const mode=location.origin==='https://appassets.androidplatform.net'?'APK':matchMedia('(display-mode: standalone)').matches || navigator.standalone?'PWA':'Web'
  const capability=(label,value)=>label+' '+(value?'disponible':'indisponible')
  $('client-capabilities').textContent=[
    $('app-version').textContent,browser,mode,
    'Construction '+(import.meta.url.match(/\/(g[a-f0-9]{20})-app\.js/)?.[1] || 'locale'),
    capability('Pont de diffusion',typeof window.guuuCast==='function'),
    capability('Émetteur Web Cast configuré',document.querySelector('meta[name=guuu-cast-origin]')?.content),
    'Diffusion TV avec association chiffrée uniquement',
    capability('Écriture de fichier',window.showSaveFilePicker),
    capability('Export de dossier',window.guuuDirectoryPicker || window.showDirectoryPicker),
    capability('Import de dossier',window.guuuPickDirectory || 'webkitdirectory' in $('folders')),
    capability('Lecture',viewer),
    'Erreurs de rendu des transferts : '+(queues.get(current)?.renderErrors || 0)
  ].join(' · ')
}
let fileTarget
function lockSession(session) {
  sharedLinks.delete(session)
  const queue=queues.get(session)
  queues.delete(session)
  queue?.close()
  session.lock()
}
function batchLabel(direction,entries) {
  return direction+' · '+(entries[0]?.name||'Sélection')+(entries.length>1?' + '+(entries.length-1):'')
}
function queueFor(session) {
  if(!queues.has(session)) {
    const queue=new TransferQueue(job=>{
      if(job.state==='running' && current===session) tasks.get('sample')?.abort()
      notifyTransfer(job,job.state)
      if(!queues.has(session) || current!==session || $('drive').hidden) return
      const changed=job.row?.dataset.state!==job.state
      if(job.state==='removed') job.row?.remove()
      else updateJob(job)
      if(!changed) return
      if(!job.execute && job.label.startsWith('Archive ZIP')) $('account-wait').textContent=''
      showQueue(session,job.state==='queued' || job.state==='failed')
      if(!tasks.size && job.state==='complete' && queue.jobs.every(item=>item.state==='complete') &&
        !$('transfer-list').contains(document.activeElement)) $('transfers').open=false
      if(!job.execute && job.state!=='removed' && !busy){
        render()
        if(job.state==='complete' || (job.summary?.sent>0 && ['failed','cancelled'].includes(job.state))){
          void syncHandle.onBatchComplete?.(session)
        }
      }
    },isPlaying,()=>syncHandle.onBatchGroup?.(session),()=>{
      if(current!==session || $('drive').hidden) return
      $('transfer-list').replaceChildren()
      for(const job of queue.jobs) delete job.row
      showQueue(session,true)
    })
    queues.set(session,queue)
  }
  return queues.get(session)
}
function updateJob(job) {
  if(!job.row) {
    job.row=text('article','','transfer')
    job.hint=job.label.startsWith('Archive ZIP') ? 'Le ZIP doit être téléchargé en une fois. Réessayez avec moins de fichiers.' :
      job.label.startsWith('Import') ?
      (current.access==='owner'?'Pour reprendre, sélectionnez le même lot dans le même ordre et le même dossier.':'Dépôt invité sans reprise après rechargement. Vérifiez les fichiers déjà déposés.') :
      'Pour reprendre, sélectionnez le même lot dans le même ordre et le même dossier local. Conservez les marqueurs de reprise.'
    job.stateText=text('span','','state')
    job.stateText.setAttribute('role','status')
    job.bar=document.createElement('progress')
    job.bar.setAttribute('aria-label',job.label)
    job.detail=text('small','')
    job.warningText=text('small','')
    job.warningText.setAttribute('role','status')
    job.pause=button('Pause',job.toggle,'pause')
    job.cancelButton=button('Annuler',job.cancel,'cancel')
    job.close=button('Retirer',job.dismiss,'dismiss')
    const actions=text('div','','actions')
    actions.append(job.pause,job.cancelButton,job.close)
    job.row.append(text('strong',job.label),job.stateText,job.bar,job.detail,actions,job.warningText)
  }
  if(job.row.dataset.state!==job.state) {
    job.row.dataset.state=job.state
    job.stateText.textContent=transferStates[job.state]
    job.pause.textContent=job.state==='paused'?'Reprendre':'Pause'
    const focused=job.row.contains(document.activeElement)
    job.pause.hidden=job.cancelButton.hidden=!job.execute || job.state==='cancelling'
    job.close.hidden=!!job.execute
    if(focused && !job.execute) job.close.focus({preventScroll:true})
  }
  if(job.total>0) {
    job.bar.max=job.total
    job.bar.value=job.done
  }
  job.bar.hidden=!job.execute && !job.total
  const reason=job.error
  const failure=reason instanceof VaultError || reason instanceof S3Error || reason instanceof ExportError || reason?.code==='guuu_directory' ?
    reason.message : 'Vérifiez les droits, la connexion et les limites de taille, puis sélectionnez à nouveau les fichiers.'
  const bytes=job.total?size(job.done)+' / '+size(job.total):''
  const s=job.summary || job.error?.summary
  const summaryText=s ? [
    s.sent ? s.sent+' envoyé'+(s.sent>1?'s':'') : '',
    s.exported ? s.exported+' exporté'+(s.exported>1?'s':'') : '',
    s.skipped ? s.skipped+' déjà présent'+(s.skipped>1?'s':'') : '',
    Array.isArray(s.failed) && s.failed.length ? s.failed.length+' en conflit' : '',
    typeof s.totalFiles==='number' && ['failed','cancelled'].includes(job.state)
      ? Math.max(0,s.totalFiles-(s.sent||0)-(s.skipped||0))+' à reprendre' : ''
  ].filter(Boolean).join(' · ') : ''
  const hint=['cancelled','failed'].includes(job.state)?
    (job.kind==='import' && !job.started?'Aucun envoi commencé.':
    (summaryText ? '' : (job.kind==='import'?'Import interrompu. ':''))+job.hint):''
  const warning=job.execute ? job.warning || '' : ''
  if(job.warningText.textContent!==warning) job.warningText.textContent=warning
  job.warningText.hidden=!warning
  job.detail.textContent=[bytes,summaryText,job.state==='failed'?failure:job.execute?job.report:'',hint].filter(Boolean).join(' · ')
}
function showQueue(session,expand=false) {
  const jobs=queues.get(session)?.jobs || []
  const list=$('transfer-list')
  for(const job of jobs) {
    updateJob(job)
    if(job.row.parentNode!==list) list.append(job.row)
  }
  const count=state=>jobs.filter(job=>job.state===state).length
  const running=count('running')+tasks.size+Number(!!mediaStatus?.active)
  const stopping=count('cancelling')
  const failures=jobs.filter(job=>job.state==='failed').length
  const activity=!!mediaStatus || !$('sample-task').hidden || !$('reconnect-task').hidden
  const mediaOnly=mediaStatus&&running===Number(!!mediaStatus.active)&&
    !count('paused')&&!count('queued')&&!stopping&&!failures&&$('sample-task').hidden&&$('reconnect-task').hidden
  transferText.data=mediaOnly?'Transferts':(activity?'Transferts et tâches · ':'Transferts · ')+running+' en cours · '+count('paused')+' en pause · '+count('queued')+' en attente'+(stopping?' · '+stopping+' en arrêt':'')+(failures?' · '+failures+' en échec':'')
  $('transfers').hidden=!jobs.length && !activity
  if(expand) $('transfers').open=true
  transferNotice()
}

let selecting=false, pickerGeneration=0
const selection=new Set()
// Keep only item identifiers and session identity. Never access the OS clipboard.
let clipboard
function clearClipboard(message='') {
  const operation=clipboard
  clipboard=undefined
  if(operation?.controller){
    operation.controller.abort()
    notifyTransfer(operation,"cancelled")
  }
  $('clipboard-progress').hidden=true
  $('clipboard').hidden=true
  $('clipboard-status').textContent=''
  $('clipboard-result').textContent=message
}
function pasteDestination(){
  return current?.access==='owner' && section===sections[0] && !$('search').value.trim()
}
function renderClipboard(){
  if(!clipboard) return
  const {ids,mode,session,controller}=clipboard
  if(session!==current || session.locked || current.access!=='owner') return clearClipboard()
  if(!controller && session.hasEntry && ids.some(id=>!session.hasEntry(id))) return clearClipboard('Presse-papiers vidé. Un élément n’est plus disponible.')
  $('clipboard').hidden=false
  $('paste-here').disabled=!!controller || !pasteDestination()
  $('cancel-paste').disabled=!!controller?.signal.aborted
  if(controller) return
  const count=ids.length+(ids.length===1?' élément':' éléments')
  $('clipboard-status').textContent=count+(mode==='copy'?' à copier':' à déplacer')+
    (pasteDestination()?' · '+$('heading').textContent:' · Ouvrez un dossier dans Mon Drive.')
}
function preparePaste(mode,ids){
  const session=available()
  if(session?.access!=='owner' || section===trashSection || !ids.length || clipboard?.controller) return
  clearClipboard()
  clipboard={session,mode,ids}
  resetSelection()
  render()
  $('clipboard').scrollIntoView({block:'nearest'})
  $($('paste-here').disabled?'cancel-paste':'paste-here').focus({preventScroll:true})
}
function cancelPaste(){
  if(!clipboard?.controller) return clearClipboard()
  clipboard.controller.abort()
  $('clipboard-status').textContent='Annulation en cours…'
  $('cancel-paste').disabled=true
}
async function pasteHere(){
  const job=clipboard
  if(!job || job.controller || available()!==job.session || !pasteDestination()) return
  const destination=parent
  const title=$('heading').textContent
  const controller=job.controller=new AbortController()
  job.cancel=()=>{if(clipboard===job) cancelPaste()}
  notifyTransfer(job,'running')
  $('clipboard-result').textContent=''
  const bar=$('clipboard-progress')
  bar.removeAttribute('value')
  bar.hidden=false
  $('clipboard-status').textContent='Préparation du collage…'
  render()
  let message=''
  try{
    const showProgress=({done,total,units,work,bytes})=>{
      if(clipboard!==job || controller.signal.aborted) return
      notifyTransfer(job,'running')
      if(total>0){
        bar.max=work
        bar.value=units
      }
      $('clipboard-status').textContent=(job.mode==='copy'?'Copie':'Déplacement')+
        ' vers '+title+' · '+done+' / '+total+(bytes?' · '+size(bytes)+' · '+Math.floor(100*units/work)+' %':'')
    }
    const result=await job.session.paste(job.mode,job.ids,destination,showProgress,
      {signal:controller.signal,onBlock:showProgress})
    message=result.total===0?'Les éléments sont déjà dans ce dossier.':
      (job.mode==='copy'?'Copie terminée':'Déplacement terminé')+' · '+result.done+' / '+result.total+' · '+title
  }catch(reason){
    const interrupted=controller.signal.aborted || reason?.name==='AbortError'
    const detail=reason instanceof VaultError || reason instanceof S3Error ? reason.message :
      'Vérifiez la destination et la connexion, puis actualisez.'
    message=interrupted?'Collage annulé.':'Collage impossible. '+detail
    if(reason?.done>0) message+=' Résultat partiel · '+reason.done+' / '+reason.total+' dans '+title+'. Actualisez avant de réessayer.'
    else if(!interrupted) job.retry=true
  }finally{
    notifyTransfer(job,'complete')
    if(clipboard===job){
      bar.hidden=true
      $('account-wait').textContent=''
      job.controller=undefined
      if(job.retry) {
        job.retry=false
        $('clipboard-result').textContent=message
      } else clearClipboard(message)
      render()
    }
  }
}
$('copy-selection').onclick=()=>preparePaste('copy',[...selection])
$('cut-selection').onclick=()=>preparePaste('move',[...selection])
$('paste-here').onclick=pasteHere
$('cancel-paste').onclick=cancelPaste
document.addEventListener('keydown',event=>{
  if(toolsView(destination()) || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.defaultPrevented ||
    event.repeat || event.isComposing || section===trashSection || available()?.access!=='owner' || clipboard?.controller) return
  if(event.target.isContentEditable || event.target.closest?.('dialog,textarea,select,input:not([type=checkbox])')) return
  const key=event.key.toLowerCase()
  if(key==='v' && clipboard && pasteDestination()){
    event.preventDefault()
    void pasteHere()
  } else if((key==='c'||key==='x') && selection.size && !window.getSelection()?.toString()){
    event.preventDefault()
    preparePaste(key==='c'?'copy':'move',[...selection])
  }
})
function number(n,label){return n.toLocaleString('fr-FR')+' '+label+(n>1?'s':'')}
function trashSummary({count,files,folders,bytes}){
  return number(count,'élément')+' · '+number(folders,'dossier')+' · '+number(files,'fichier')+' · '+size(bytes)
}
function changeTrash(restore,ids){
  const session=available()
  if(session?.access!=='owner' || restore!==(section===trashSection) || !ids.length) return
  if(clipboard?.controller || singleDownload || queues.get(session)?.jobs.some(job=>job.execute)){
    return error('Terminez ou annulez les transferts en cours avant de modifier la corbeille.')
  }
  $('trash-result').textContent=''
  void run(async s=>{
    const approve=async plan=>{
      if(current!==s || s.locked) return false
      const action=restore?'Restaurer les éléments sélectionnés ?':'Supprimer les éléments sélectionnés et les placer dans la corbeille ?'
      return confirm(action+'\n'+trashSummary(plan)+'\nDossiers et contenu comptés une seule fois, même hors de la vue actuelle.'+
        (restore?'':' Aucun fichier ne sera effacé du stockage S3. Les liens déjà diffusés ne seront pas révoqués.'))
    }
    let result
    try{result=await (restore?s.restoreEntries(ids,approve,s.signal):s.trashEntries(ids,approve,s.signal))}
    catch(reason){
      if(current===s && !s.locked) $('trash-result').textContent='Opération non confirmée. Certains éléments ont pu changer. Actualisez le Drive et vérifiez la corbeille avant de réessayer.'
      throw reason
    }
    if(!result || current!==s || s.locked) return
    resetSelection()
    $('trash-result').textContent=(restore?'Restauration terminée':'Déplacement vers la corbeille terminé')+' · '+trashSummary(result)
  })
}
$('delete-selection').onclick=()=>changeTrash(false,[...selection])
$('restore-selection').onclick=()=>changeTrash(true,[...selection])
function resetSelection() {
  selection.clear()
  selecting=false
  $('selection').hidden=true
  $('selection-count').textContent=''
  $('select-files').setAttribute('aria-pressed','false')
  $('select-all').onchange=null
  for(const id of ['play-selection','playlist-selection','export-files']) $(id).onclick=null
}
$('select-files').onclick=()=>{
  if(selecting) resetSelection()
  else selecting=true
  render()
}
$('clear-selection').onclick=()=>{
  selection.clear()
  render()
  $('select-files').focus()
}
function selectionStatus(visible) {
  const trash=section===trashSection
  let matches=0
  for(const entry of visible) if(selection.has(entry.id)) matches++
  $('select-all').disabled=!visible.length
  $('select-all').checked=!!matches && matches===visible.length
  $('select-all').indeterminate=matches>0 && matches<visible.length
  for(const id of ['copy-selection','cut-selection']) {
    $(id).hidden=trash || current.access!=='owner'
    $(id).disabled=!selection.size || !!clipboard?.controller
  }
  $('delete-selection').hidden=trash || current.access!=='owner'
  $('restore-selection').hidden=!trash || current.access!=='owner'
  $('delete-selection').disabled=$('restore-selection').disabled=!selection.size
  $('catalog-selection').hidden=!catalogEnabled.checked || trash || current.access==='inbox'
  $('catalog-selection').disabled=!selection.size
  $('catalog-selection').onclick=()=>catalogAction([...selection])
  $('share-selection').hidden=trash || !canShare()
  $('play-selection').hidden=$('export-files').hidden=trash
  for(const id of ['share-selection','play-selection','playlist-selection','clear-selection','export-files'])
    $(id).disabled=!selection.size
  $('selection-count').textContent=selection.size+(selection.size===1?' élément sélectionné':' éléments sélectionnés')+
    (selection.size>matches?' · '+(selection.size-matches)+' hors de cette vue':'')
}
function configureSelection(visible,byId) {
  $('select-files').hidden=current.access==='inbox' || (!selecting && !visible.length)
  $('select-files').textContent=selecting?'Terminer':'Sélectionner'
  $('select-files').setAttribute('aria-pressed',String(selecting))
  $('selection').hidden=!selecting
  if(!selecting) return
  const session=current
  const picker=()=>window.guuuDirectoryPicker || window.showDirectoryPicker
  const android=location.origin==='https://appassets.androidplatform.net'
  $('selection-help').textContent='Sous-dossiers inclus. '+(picker() || android ?
    'Téléchargement dans le dossier local de votre choix.' : 'Téléchargement en ZIP · 128 Mio et 10 000 éléments maximum.')
  $('playlist-selection').hidden=section===trashSection || session.access!=='owner'
  if(section===trashSection) $('selection-help').textContent='Restaurer un dossier inclut son contenu, même hors filtre.'
  for(const id of selection) if(!byId.has(id)) selection.delete(id)
  const chosen=()=>Array.from(selection,id=>byId.get(id))
  selectionStatus(visible)
  $('select-all').onchange=()=>{
    const checked=$('select-all').checked
    for(const entry of visible) {
      if(checked) selection.add(entry.id)
      else selection.delete(entry.id)
    }
    render()
  }
  if(section===trashSection) return
  function play(asList) {
    if(!selection.size || current!==session || session.access==='inbox') return
    error()
    try {
      const {entries,skipped}=expandQueue([...byId.values()],chosen())
      if(!entries.length) return error('Aucun fichier compatible dans la sélection. Essayez de la télécharger.')
      if(asList) {
        if(session.access==='owner') addToPlaylist(entries[0],entries,skipped)
      } else void run(s=>preview(s,entries[0],entries,false,skipped))
    } catch { error('Sélection indisponible. Actualisez le compte puis réessayez.') }
  }
  $('play-selection').onclick=()=>play(false)
  $('playlist-selection').onclick=()=>play(true)
  $('export-files').onclick=async()=>{
    const entries=chosen()
    if(!entries.length || current!==session || session.access==='inbox') return
    error()
    try {
      const ticket=pickerGeneration
      const pick=picker()
      if(!pick){
        if(android) return error('Sélecteur Android indisponible. Rouvrez GUUU puis réessayez.')
        const {planZip,exportZip}=await import('./zip-export.js').catch(()=>{
          throw new VaultError('Module ZIP indisponible. Rechargez GUUU. [module]')
        })
        if(ticket!==pickerGeneration || current!==session || session.locked || $('drive').hidden) return
        const lots=planZip(session,entries)
        if(lots.length>1 && !window.confirm('Télécharger '+lots.length+' archives ZIP séparées ? Autorisez les téléchargements multiples dans votre navigateur.')) return
        for(const [index,lot] of lots.entries()){
          const suffix=lots.length>1?'-'+(index+1)+'-sur-'+lots.length:''
          queueFor(session).enqueue(batchLabel('Archive ZIP'+suffix,entries),async control=>{
            await control.wait()
            const blob=await exportZip(session,entries,control,lot)
            await control.wait()
            if(ticket!==pickerGeneration || current!==session || session.locked || $('drive').hidden)
              throw new VaultError('Compte changé. Relancez le téléchargement ZIP depuis le compte initial.')
            saveBackup(blob,'GUUU-sélection'+suffix+'.zip')
          },undefined,{kind:'zip'})
        }
      }else{
        const root=await pick.call(window,{mode:'readwrite'})
        if(!root || ticket!==pickerGeneration || current!==session || session.locked || $('drive').hidden) return root?.release?.()
        queueFor(session).enqueue(batchLabel('Téléchargement',entries),
          control=>exportFiles(session,entries,root,control), root.release,{kind:'export'})
      }
      resetSelection()
      render()
    } catch(reason) {
      if(reason.name!=='AbortError' && current===session) error(reason instanceof ExportError || reason instanceof VaultError ? reason.message : 'Dossier inaccessible. Autorisez l’écriture dans un dossier local.')
    }
  }
}
let singleDownload
const downloadStatus=text('div','')
downloadStatus.setAttribute('role','status')
$('status').after(downloadStatus)
async function downloadOne(entry) {
  if(entry.size>256*1024**2 && !window.showSaveFilePicker){
    if(window.guuuDirectoryPicker || window.showDirectoryPicker){
      selecting=true
      selection.add(entry.id)
      render()
      $('export-files').focus()
      progress('Au-delà de 256 Mio, choisissez Télécharger pour enregistrer la sélection dans un dossier.')
    }else error('Au-delà de 256 Mio, utilisez un appareil autorisant l’écriture dans un dossier local. [size]')
    return
  }
  if(singleDownload) {
    downloadStatus.textContent='Téléchargement individuel déjà en cours. Attendez la fin ou utilisez Sélectionner pour un lot.'
    return
  }
  const session=current
  const controller=singleDownload=new AbortController()
  error()
  downloadStatus.textContent='Téléchargement en cours · '+entry.name
  try {
    await download(session,entry,controller)
  } catch(reason) {
    if(!controller.signal.aborted && current===session && reason.name!=='AbortError')
      error(downloadFailure(reason))
  } finally {
    if(singleDownload===controller) {
      singleDownload=null
      $('account-wait').textContent=''
      downloadStatus.textContent=''
    }
  }
}

// L’historique est déchiffré uniquement pendant la session du propriétaire.
const sharedLinks=new WeakMap()
const linkLoads=new WeakMap(), historyWarnings=new WeakMap(), unreadableHistory=new WeakSet()
let linkTask, linkTimer, revealTimer, restoreLink
function maskLink(){
  clearTimeout(revealTimer)
  restoreLink?.()
  restoreLink=undefined
  $('link-url').type='password'
}
$('link-url').onblur=maskLink
$('link-url').oncopy=()=>setTimeout(maskLink,0)
document.addEventListener('visibilitychange',()=>{if(document.hidden) maskLink()})
function loadHistory(session){
  if(!linkLoads.has(session)){
    const loading=(async()=>{
      try{
        const items=await session.loadLinks()
        if(!session.locked) sharedLinks.set(session,new Map(items.map(item=>[item.id,item])))
      }catch{
        unreadableHistory.add(session)
        historyWarnings.set(session,'Historique illisible. Publication suspendue pour préserver les liens existants.')
      }
    })()
    linkLoads.set(session,loading)
  }
  return linkLoads.get(session)
}
async function saveHistory(session){
  if(!session.locked && sharedLinks.has(session) && !unreadableHistory.has(session)){
    let warning=''
    try{
      const durable=await session.saveLinks([...sharedLinks.get(session).values()])
      if(!durable) warning='Historique temporaire ou modifié ailleurs. Vérifiez les autres fenêtres. Les changements peuvent être perdus en quittant cette page.'
    }catch{
      warning='Historique non enregistré. Révoquez ou retirez des liens avant de verrouiller ce compte.'
    }
    historyWarnings.set(session,warning)
  }
  if(current===session && $('link-dialog').open){
    $('link-storage').textContent=historyWarnings.get(session)||''
    $('retry-history').hidden=!historyWarnings.get(session)
  }
  return !historyWarnings.get(session)
}
$('retry-history').onclick=()=>{if(canShare() && !linkTask) void saveHistory(current)}
function canShare(){
  return current?.access==='owner' && !isOwnerInbox()
}
$('pair-start').onclick=$('pair-relay').onclick=event=>{
  if(!canShare()) return
  if(busy){$('account-wait').textContent='Attendez la fin de l’opération avant d’associer un appareil.';return}
  $('account-wait').textContent=''
  void startPair(current,event.currentTarget.id==='pair-relay')
}
function updateLinks(){
  $('pair-advanced').hidden=$('pair-start').hidden=!canShare()
  $('manage-links').hidden=!canShare()
  if(canShare()) void loadHistory(current).then(renewSharedAccess)
}
const checkedAccess=new WeakMap(), attempts=new WeakMap(), renewedAt=new WeakMap()
let renewingAccess=false
function protectedLink(url){
  return parseLink(url).fragment.split('.')[3]==='1'
}
async function renewSharedAccess(){
  const session=current
  if(renewingAccess || !canShare() || busy || document.hidden || $('link-dialog').open) return
  const links=sharedLinks.get(session)
  if(!links) return
  renewingAccess=true
  try{
    for(const link of links.values()){
      if(current!==session || session.locked || busy || $('link-dialog').open) break
      if(link.direct || link.expires!==PERMANENT || link.revoked || !link.version ||
        link.accessUntil>Date.now()+3*86400000 || checkedAccess.get(link)>Date.now() ||
        protectedLink(link.url)) continue
      checkedAccess.set(link,Date.now()+6*3600000)
      try{
        const result=await session.updateLink(link,{automatic:true,signal:session.signal})
        if(result && links.get(link.id)===link && !session.locked){
          const refreshed={...link,...result}
          renewedAt.set(refreshed,Date.now())
          links.set(link.id,refreshed)
          await saveHistory(session)
          if(current===session && $('link-dialog').open && !linkTask) selectLink()
        }
      }catch(reason){
        if(session.locked) break
        const count=attempts.get(link)||0
        if(reason.transient && count<3){
          const delay=Math.min([60000,300000,1800000][count],Math.max(15000,(link.accessUntil-Date.now())/4 || 60000))
          attempts.set(link,count+1)
          checkedAccess.set(link,Date.now()+delay)
          const timer=setTimeout(renewSharedAccess,delay+10)
          session.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
          historyWarnings.set(session,'Réseau indisponible. Nouvelle tentative prévue si le coffre reste ouvert.')
        }else{
          checkedAccess.set(link,Infinity)
          historyWarnings.set(session,'Actualisation suspendue. Vérifiez la version, les droits et la sélection dans Mes liens.')
        }
      }
    }
  }finally{renewingAccess=false}
}
window.addEventListener('online',renewSharedAccess)
setInterval(renewSharedAccess,3600000)
document.addEventListener('visibilitychange',renewSharedAccess)
function closeLink(){
  $('view-received').hidden=$('retry-history').hidden=true
  clearTimeout(linkTimer)
  resetLinkUpdate()
  $('link-storage').textContent=''
  $('link-renew-options').hidden=true
  linkTask?.abort()
  linkTask=null
  $('link-dialog').close()
  $('link-close').textContent='Fermer'
  $('link-result').inert=false
  $('link-form').reset()
  $('link-form').inert=false
  $('link-form').onsubmit=null
  $('link-relay-mode').onchange=null
  $('link-mode-help').textContent=''
  $('link-list').replaceChildren()
  $('link-status').textContent=$('link-summary').textContent=$('link-expiry').textContent=''
  qr('link-qr')
  maskLink()
  $('link-url').value=''
}
$('link-close').onclick=closeLink
$('link-dialog').oncancel=event=>{event.preventDefault();closeLink()}
$('link-cleanup').onclick=async()=>{
  const session=current, links=sharedLinks.get(session)
  if(!canShare() || !links || linkTask || !confirm('Supprimer sur S3 jusqu’à dix manifestes directs expirés et inchangés ? Les fichiers originaux et l’historique seront conservés.')) return
  const task=linkTask=new AbortController()
  $('link-result').inert=true
  try{
    const {removed,failed}=await session.cleanupExpiredShares([...links.values()],task.signal)
    if(task!==linkTask || current!==session) return
    for(const id of removed) if(links.has(id)) links.set(id,{...links.get(id),revoked:true})
    if(removed.length) await saveHistory(session)
    if(task===linkTask){
      showLinks('expired')
      $('link-status').textContent=removed.length+' suppression(s) confirmée(s) · '+failed.length+' échec(s). Seuls les manifestes enregistrés et vérifiables sont concernés.'
    }
  }catch{
    if(task===linkTask) $('link-status').textContent='Nettoyage non confirmé. Vérifiez vos droits de suppression et le stockage.'
  }finally{
    if(task===linkTask){linkTask=null;$('link-result').inert=false}
  }
}
$('link-filter').onchange=()=>showLinks($('link-filter').value)
function showLinks(filter='all'){
  clearTimeout(linkTimer)
  $('link-filter').value=filter
  $('link-cleanup').hidden=filter!=='expired'
  const links=sharedLinks.get(current)
  $('link-form').hidden=true
  $('link-result').hidden=!links?.size
  $('link-history').hidden=!links?.size
  $('link-storage').textContent=historyWarnings.get(current)||''
  $('retry-history').hidden=!historyWarnings.get(current) || unreadableHistory.has(current)
  $('view-received').hidden=false
  $('link-title').textContent='Mes liens de partage'
  $('link-status').textContent=links?.size?'':'Aucun partage enregistré sur cet appareil.'
  $('link-list').replaceChildren()
  let index=0
  for(const [id,link] of links || []){
    if(filter!=='all' && (link.expires<=Date.now())!==(filter==='expired')) continue
    $('link-list').add(new Option(++index+' · '+link.label+' · '+expiry(link),id))
  }
  $('link-details').hidden=$('link-history').hidden=!index
  if(!index && links?.size) $('link-status').textContent='Aucun partage dans cette catégorie.'
  if(index) selectLink()
  else { qr('link-qr'); $('link-url').value=$('link-expiry').textContent='' }
}
$('link-ttl').onchange=()=>{
  const custom=$('link-ttl').value==='custom'
  $('link-custom').disabled=$('link-custom').parentElement.hidden=!custom
  $('link-permanent').hidden=$('link-ttl').value!=='permanent'
}
function expiry(link){
  if(link.expires===PERMANENT) return 'Adresse stable · Sans expiration'+(link.accessUntil?
    ' · Accès aux fichiers '+(link.accessUntil<=Date.now()?'à actualiser':'valide jusqu’au '+new Date(link.accessUntil).toLocaleString('fr-FR')):'')
  return 'Expiration le '+new Date(link.expires).toLocaleString('fr-FR')
}
function remainingAccess(link){
  const until=residualUntil(link)
  const limit=until===null?
    'Les autorisations S3 déjà émises peuvent rester valides jusqu’à sept jours après leur émission.'+
    (link.accessUntil?' Dernière échéance connue sur cet appareil · '+new Date(link.accessUntil).toLocaleString('fr-FR')+'.':''):
    'Les autorisations S3 déjà émises peuvent rester valides jusqu’au '+new Date(until).toLocaleString('fr-FR')+'.'
  return limit+' Les téléchargements en cours peuvent continuer. Les copies obtenues restent accessibles.'
}
function selectLink(){
  const link=sharedLinks.get(current)?.get($('link-list').value)
  if(!link) return
  clearTimeout(linkTimer)
  const expired=link.expires<=Date.now()
  const unavailable=expired || !!link.revoked
  maskLink()
  $('link-url').value=unavailable?'':link.url
  $('link-url').parentElement.hidden=unavailable
  qr('link-qr')
  $('link-expiry').textContent=(expired?'Expiré · ':'')+expiry(link)+(link.direct?' · S3 direct · ':' · Service de partage avancé · ')+link.origin+(link.version?' · Version '+link.version:'')
  $('link-status').textContent=''
  $('link-copy').hidden=!link.url.startsWith('https://')
  try{$('link-web').hidden=!newLinkRoute().launchBase}catch{$('link-web').hidden=true}
  $('link-code').disabled=$('link-web').disabled=$('link-file').disabled=$('link-show-qr').disabled=$('link-copy').disabled=unavailable
  if(link.revoked) $('link-status').textContent='Manifeste retiré du stockage.'
  $('link-replacement').hidden=!link.direct || !!link.revoked
  if(renewedAt.has(link)) $('link-expiry').textContent+=' · Renouvelé le '+new Date(renewedAt.get(link)).toLocaleString('fr-FR')
  if(link.expires===PERMANENT) $('link-expiry').textContent+=protectedLink(link.url)?
    ' · Actualisation manuelle avec la phrase.':' · Renouvellement sur appareil ouvert. Après fermeture, reprise à la prochaine ouverture autorisée.'
  $('link-renew').hidden=$('link-update').hidden=!!link.direct
  $('link-update').disabled=unavailable || !link.version
  $('link-update-help').textContent=link.direct?
    (!expired && !link.etag?'ETag absent. Vérifiez son exposition CORS puis utilisez Vérifier le manifeste S3. Sans preuve de version, le retrait reste bloqué.':'Partage S3 direct. Pour modifier sa durée ou son contenu, créez un nouveau lien depuis le Drive.'):
    link.version?'Actualiser publie la sélection actuelle sur ce même lien. Renouveler crée un nouveau lien.':'Ancien lien · Renouvelez-le pour pouvoir l’actualiser.'
  $('link-check').hidden=!link.direct || !!link.revoked
  $('link-revoke').hidden=unavailable || (!!link.direct && !link.etag)
  if(!unavailable) $('link-update-help').textContent+=' '+remainingAccess(link)
  if(!expired && link.expires!==PERMANENT) linkTimer=setTimeout(selectLink,Math.max(1,link.expires-Date.now()))
}
$('link-list').onchange=selectLink
$('view-received').onclick=()=>{
  if(linkTask || busy || $('link-revoke').disabled) return
  closeLink()
  $('received-panel').open=true
  void showPaste()
}
$('view-sent').onclick=()=>{
  if(!canShare() || busy) return
  closePasteLink()
  $('manage-links').click()
}
$('manage-links').onclick=async()=>{
  if(!canShare() || busy) return
  const session=current
  await loadHistory(session)
  if(session!==current || $('drive').hidden) return
  showLinks()
  $('link-dialog').showModal()
}
function resetLinkUpdate(){
  $('link-update-panel').hidden=$('link-update-preview').hidden=$('link-update-form').hidden=true
  $('link-update-form').reset()
  $('link-update-files').replaceChildren()
  $('link-update-diff').open=false
  $('link-update-more').onclick=null
  $('link-update-diff').querySelector('ol').replaceChildren()
  $('link-update-info').textContent=$('link-update-status').textContent=$('link-update-count').textContent=''
  $('link-update-consent').checked=false
  $('link-update-confirm').disabled=true
  $('link-update-cancel').disabled=false
  $('link-update-consent').onchange=$('link-update-form').onsubmit=null
  for(const id of ['confirm','cancel','next','prev']) $('link-update-'+id).onclick=null
}
function reviewFiles(items,folders){
  const files=[...folders.map(folder=>({path:folder.path,folder:true})),...items]
  const list=$('link-update-files'), pageSize=50
  const prev=$('link-update-prev'), next=$('link-update-next')
  $('link-update-pages').hidden=files.length<=pageSize
  function page(start){
    const end=Math.min(start+pageSize,files.length)
    list.start=start+1
    list.replaceChildren(...files.slice(start,end).map(file=>{
      const row=document.createElement('li')
      row.append(text('bdi',file.path),text('small',file.folder?' · Dossier':' · '+size(file.size)))
      return row
    }))
    list.scrollTop=0
    $('link-update-count').textContent=items.length+(items.length===1?' fichier':' fichiers')+
      (folders.length?' · '+folders.length+(folders.length===1?' dossier':' dossiers'):'')+
      (files.length>pageSize?' · '+(start+1)+' à '+end:'')
    prev.disabled=!start
    next.disabled=end===files.length
    prev.onclick=()=>page(start-pageSize)
    next.onclick=()=>page(end)
    list.focus()
  }
  page(0)
}
$('link-update').onclick=()=>{
  const session=current, links=sharedLinks.get(session)
  const link=links?.get($('link-list').value)
  if(!canShare() || !link || link.direct || linkTask || $('link-revoke').disabled) return
  if(link.expires<=Date.now()) return selectLink()
  const task=linkTask=new AbortController()
  const {signal}=task
  clearTimeout(linkTimer)
  qr('link-qr')
  maskLink()
  $('link-url').value=''
  $('link-result').hidden=true
  $('link-title').textContent='Actualiser le partage'
  $('link-status').textContent=''
  $('link-update-panel').hidden=false
  $('link-update-info').textContent=link.label+' · '+link.origin+' · '+expiry(link)
  const status=$('link-update-status')
  function finish(message){
    if(linkTask!==task) return
    task.abort()
    linkTask=null
    resetLinkUpdate()
    $('link-result').hidden=false
    $('retry-history').hidden=!historyWarnings.get(current) || unreadableHistory.has(current)
  $('view-received').hidden=false
  $('link-title').textContent='Mes liens de partage'
    selectLink()
    $('link-status').textContent=message
    $('link-status').scrollIntoView({block:'nearest'})
  }
  if(link.expires!==PERMANENT) linkTimer=setTimeout(()=>finish('Ce lien a expiré.'),Math.max(1,link.expires-Date.now()))
  $('link-update-cancel').onclick=()=>finish('Actualisation annulée.')
  async function review({files,folders=[],changes=[],origin,expires,version}){
    if(signal.aborted || current!==session || origin!==link.origin || expires!==link.expires || version!==link.version || !(files.length || folders.length)) return false
    status.textContent=''
    $('link-update-preview').hidden=false
    const diff=$('link-update-diff')
    const more=$('link-update-more'),list=diff.querySelector('ol')
    diff.querySelector('summary').textContent=changes.length+
      (changes.length===1?' changement':' changements')+' depuis la dernière publication'
    list.replaceChildren()
    const showMore=()=>{
      const start=list.childElementCount
      for(const change of changes.slice(start,start+50)){
        const row=document.createElement('li')
        row.append(change.action+' · ')
        if(change.from) row.append(text('bdi',change.from),' → ')
        row.append(text('bdi',change.path))
        list.append(row)
      }
      more.hidden=list.childElementCount>=changes.length
    }
    more.onclick=showMore
    showMore()
    reviewFiles(files,folders)
    const consent=$('link-update-consent'), publish=$('link-update-confirm')
    consent.onchange=()=>{publish.disabled=!consent.checked}
    return new Promise(resolve=>{
      const cancel=()=>resolve(false)
      signal.addEventListener('abort',cancel,{once:true})
      publish.onclick=()=>{
        if(signal.aborted || !consent.checked || session!==current || Date.now()>=expires) return
        signal.removeEventListener('abort',cancel)
        $('link-update-preview').hidden=true
        $('link-update-cancel').disabled=true
        status.textContent='Publication en cours…'
        resolve(true)
      }
    })
  }
  async function update(){
    const phrase=$('link-update-phrase').value
    $('link-update-phrase').value=''
    $('link-update-form').hidden=true
    status.textContent='Vérification du partage…'
    try{
      const result=await session.updateLink(link,{signal,phrase,confirm:review,onProgress:({done,total})=>{
        if(linkTask===task) status.textContent='Préparation · '+done+' / '+total
      }})
      if(!session.locked && links.has(link.id)){
        links.set(link.id,{...link,...result})
        void saveHistory(session)
      }
      finish('Partage actualisé. Demandez aux destinataires de rouvrir le même lien.')
    }catch(error){
      finish(error instanceof LinkError || error instanceof VaultError ? error.message :
        'Actualisation non confirmée. Vérifiez le lien et votre connexion.')
    }
  }
  if(protectedLink(link.url)){
    $('link-update-form').hidden=false
    $('link-update-form').onsubmit=event=>{event.preventDefault();void update()}
    $('link-update-phrase').focus()
  }else void update()
}
$('link-replacement').onclick=$('link-renew').onclick=()=>{
  const link=sharedLinks.get(current)?.get($('link-list').value)
  if(!link || link.revoked || $('link-revoke').disabled) return
  if(link.direct && !confirm('Créer une adresse distincte ? Le premier lien reste valide sauf révocation confirmée.')) return
  clearTimeout(linkTimer)
  qr('link-qr')
  maskLink()
  $('link-url').value=''
  shareSelection(link.ids,link.label,link)
}
$('link-show-qr').onclick=()=>{
  const canvas=$('link-qr')
  if($('link-url').value) qr('link-qr',accessCode($('link-url').value))
  if(canvas.hidden) $('link-status').textContent='QR indisponible. Téléchargez le fichier .guuu.'
  else canvas.scrollIntoView({block:'nearest'})
}
$('link-file').onclick=async()=>{
  const url=$('link-url').value
  if(!url) return
  try{
    const blob=await encodeAccessFile(url)
    if(url===$('link-url').value) saveBackup(blob,'Acces-GUUU.guuu')
  }catch{
    if(url===$('link-url').value) $('link-status').textContent='Fichier indisponible. Copiez le lien.'
  }
}
$('link-code').onclick=$('link-web').onclick=$('link-copy').onclick=async event=>{
  const mode=event.currentTarget.id
  const url=$('link-url').value
  const link=sharedLinks.get(current)?.get($('link-list').value)
  if(!link || !url || link.revoked) return
  if(link.expires<=Date.now()) return selectLink()
  let output
  try{
    output=mode==='link-code'?accessCode(url):mode==='link-web'?launchUrl(url):url
    await navigator.clipboard.writeText(output)
    if($('link-url').value===url) $('link-status').textContent=mode==='link-code'?'Code copié. Gardez-le privé.':'Lien copié.'
  }catch{
    if($('link-url').value!==url) return
    if(document.hidden || !$('link-dialog').open || link.expires<=Date.now()) return maskLink()
    maskLink()
    if(!output){$('link-status').textContent='Adresse Web indisponible. Copiez le code.';return}
    $('link-url').value=output
    restoreLink=()=>{if($('link-url').value===output) $('link-url').value=url}
    revealTimer=setTimeout(maskLink,15000)
    $('link-url').type='text'
    $('link-url').focus()
    $('link-url').select()
    $('link-status').textContent='Copiez la sélection manuellement. Il sera masqué dans 15 secondes.'
  }
}
function revokeShare(session,link){
  return link.direct?session.revokeDirectLink(link,session.signal):revokeLink(link.id,link.token,link.origin)
}
$('link-forget').onclick=()=>{
  const session=current, links=sharedLinks.get(session)
  const id=$('link-list').value, link=links?.get(id)
  if(!link || linkTask || $('link-revoke').disabled) return
  if(!confirm('Retirer ce lien de votre liste sur cet appareil ? Le manifeste et les droits restent inchangés. Vous risquez de perdre le moyen de révoquer ou nettoyer ce lien.')) return
  links.delete(id)
  void saveHistory(session)
  showLinks($('link-filter').value)
  $('link-status').textContent='Entrée retirée de cette vue. Aucune révocation demandée.'
}
$('link-check').onclick=async()=>{
  const session=current,links=sharedLinks.get(session),link=links?.get($('link-list').value)
  if(!link?.direct || link.revoked || linkTask || $('link-revoke').disabled) return
  const valid=()=>current===session && !session.locked && links.get(link.id)===link &&
    $('link-list').value===link.id && $('link-dialog').open
  $('link-check').disabled=$('link-revoke').disabled=true
  try{
    const proof=await session.verifyDirectLink(link)
    if(!valid()) return
    links.set(link.id,{...link,...proof})
    selectLink()
    $('link-status').textContent=proof.revoked?'Manifeste absent. '+remainingAccess(link):
      'Manifeste identique et ETag disponible. Aucun retrait effectué.'
    await saveHistory(session)
  }catch(reason){
    if(valid()) $('link-status').textContent=reason instanceof LinkError?reason.message:
      'État inconnu. Vérifiez la connexion, les droits et les en-têtes CORS.'
  }finally{$('link-check').disabled=$('link-revoke').disabled=false}
}
$('link-revoke').onclick=async()=>{
  const session=current, links=sharedLinks.get(session)
  const id=$('link-list').value, link=links?.get(id)
  if(!link || linkTask || $('link-revoke').disabled || link.revoked) return
  if(link.expires<=Date.now()) return selectLink()
  const warning=remainingAccess(link)
  if(!confirm('Retirer l’accès par ce lien en supprimant son manifeste ? '+warning)) return
  $('link-revoke').disabled=$('link-list').disabled=true
  $('link-result').inert=true
  $('link-status').textContent='Retrait de l’accès en cours…'
  try{
    await revokeShare(session,link)
    links.delete(id)
    void saveHistory(session)
    if(current!==session || session.locked) return
    updateLinks()
    if($('link-list').value!==id) return
    showLinks()
    $('link-status').textContent='Lien révoqué. '+warning+(links.size?' Un autre lien est affiché.':'')
  }catch(reason){
    if(current===session && $('link-list').value===id) $('link-status').textContent=link.direct?
      (reason.code==='conflict'?'Révocation non confirmée. La version a changé. Vérifiez le manifeste avant toute nouvelle tentative.':'Révocation non confirmée. Vérifiez le manifeste S3 et les droits de lecture et de suppression.'):
      'Révocation non confirmée. Réessayez avant de verrouiller ce compte.'
  }finally{
    $('link-revoke').disabled=$('link-list').disabled=false
    if(!linkTask) $('link-result').inert=false
  }
}
$('share-selection').onclick=()=>shareSelection([...selection])
async function publications(ids=[]){
  const owner=current
  if(!canShare() || busy) return
  try{
    const ui=await import('./pub-ui.js')
    if(owner===current && canShare()) await ui.manage(owner,ids)
  }catch{error('Module de publication indisponible.')}
}
function shareSelection(ids,label='',previous,paged=false){
  if(!canShare() || busy || !ids.length) return
  const session=current
  const expectedRevision=session.shareRevision
  const outdated='Le contenu du Drive a changé. Fermez puis rouvrez le partage pour vérifier la sélection et confirmer à nouveau.'
  const roots=[...ids]
  $('pub-batch').onclick=()=>{$('batch-dialog').close();void publications(roots)}
  $('pub-new').onclick=()=>{closeLink();void publications(roots)}
  let scope
  try{scope=previewShare(session.entries,ids,paged);ids=scope.roots}
  catch(reason){
    const message=reason instanceof LinkError && reason.message || 'Sélection indisponible ou trop volumineuse. Vérifiez les fichiers et réduisez la sélection.'
    if(!previous && !paged && tableEnabled() && (reason.code==='batches' || message.includes('signatures')) &&
        confirm('Essayer un seul code S3 expérimental ? Les destinataires doivent disposer du lecteur de tables. Les pages chiffrées restent sur le stockage jusqu’au nettoyage S3. Vérifiez la règle d’expiration avant de continuer.')){
      return shareSelection(ids,label,previous,true)
    }
    if(reason.code==='batches' && !previous){
      const dialog=$('batch-dialog'),list=$('batch-list')
      list.replaceChildren()
      for(const [index,batch] of reason.batches.entries()){
        const button=text('button','Lot '+(index+1)+' · '+batch.count+' éléments · '+size(batch.bytes))
        button.type='button'
        button.onclick=()=>{
          dialog.close()
          if(current!==session || session.shareRevision!==expectedRevision) return error(outdated)
          shareSelection(batch.ids)
        }
        list.append(button)
      }
      dialog.showModal()
      return
    }
    if($('link-dialog').open) $('link-status').textContent=message
    else if(confirm(message+' Ouvrir le mode autonome pour cette sélection ?')) void publications(roots)
    return
  }
  const name=label || session.entries.find(entry=>entry.id===ids[0])?.name || ''
  const summary=previous?.label || ((name?name.slice(0,200)+' · ':'')+ids.length+(ids.length===1?' élément':' éléments'))
  $('view-received').hidden=$('retry-history').hidden=true
  $('link-title').textContent=previous?'Renouveler le partage':'Partager par lien'
  $('link-status').textContent=''
  $('link-renew-options').hidden=!previous
  $('link-replace').parentElement.hidden=previous?.expires<=Date.now() || !!(previous?.direct && !previous.etag)
  $('link-replace').checked=false
  $('link-replace-help').textContent=previous && previous.expires>Date.now()?remainingAccess(previous):''
  let route
  try{
    route=previous?parseLink(previous.url):newLinkRoute()
    if(paged) route={...route,webBase:null,launchBase:'',origin:''}
    if(previous && route.origin!==previous.origin) throw new Error()
    const files=scope.files.length, folders=scope.folders.length
    const counts=[files && (files===1?'1 fichier':files+' fichiers'),
      folders && (folders===1?'1 dossier':folders+' dossiers')].filter(Boolean).join(', ')
    $('link-summary').textContent=[previous?.label || (label || ids.length===1 ? name.slice(0,200) : ''),
      counts,paged?'Code S3 expérimental · lecteur récent requis':'','Profondeur '+scope.depth,folders?'Sous-dossiers inclus':'',size(scope.bytes),route.launchBase||route.webBase||'Code uniquement'].filter(Boolean).join(' · ')
  }catch{openOrigin();return}
  $('link-result').hidden=true
  $('link-form').hidden=$('link-create').disabled=false
  const relay=$('link-relay-mode'), ttl=$('link-ttl')
  relay.disabled=!!previous || !route.origin
  relay.checked=!!previous && !previous.direct
  relay.onchange=()=>{
    ttl.querySelector('[value=permanent]').disabled=!relay.checked
    if(!relay.checked && ttl.value==='permanent') ttl.value='604800'
    ttl.onchange()
    $('link-mode-help').textContent=relay.checked?
      'Service facultatif pour certains liens permanents, actualisables ou à retrait unique · '+route.origin+' · Votre accord sera demandé avant la création.':
      'S3 direct · '+session.coordinates.url+' · Adresse visible par le destinataire. Sept jours maximum. Pour les liens actualisables ou sans expiration, configurez un relais dans Partage et connexion.'
  }
  relay.onchange()
  let protectedAttempt=!!previous && protectedLink(previous.url)
  $('link-form').onsubmit=async event=>{
    event.preventDefault()
    if(linkTask || current!==session) return
    if(session.shareRevision!==expectedRevision){
      $('link-phrase').value=''
      $('link-create').disabled=true
      $('link-status').textContent=outdated
      return
    }
    const phrase=$('link-phrase').value
    if(protectedAttempt && !phrase && !confirm('Créer ce lien sans phrase de protection ?')) return
    const viaRelay=previous?!previous.direct:relay.checked
    if(!viaRelay && ttl.value==='permanent'){
      $('link-status').textContent='Choisissez une durée limitée ou activez explicitement le service de partage avancé.'
      return
    }
    if(viaRelay && !confirmCreationOrigin(route)){
      $('link-status').textContent='Création annulée. Le service de partage avancé n’a pas été contacté.'
      return
    }
    protectedAttempt=!!phrase
    const task=linkTask=new AbortController()
    $('link-form').inert=true
    $('link-phrase').value=''
    $('link-create').disabled=true
    $('link-status').textContent='Création du lien…'
    $('link-close').textContent='Annuler'
    $('link-close').focus({preventScroll:true})
    const replace=previous && $('link-replace').checked
    try{
      await loadHistory(session)
      task.signal.throwIfAborted()
      if(unreadableHistory.has(session)) throw new LinkError('Historique illisible. Publication suspendue.')
      try{
        const migration=session.checkLinkCapacity([...sharedLinks.get(session).values()],ids)
        if(migration && !confirm('L’historique pourrait nécessiter plusieurs pages chiffrées. Une ancienne version ne pourra plus les lire. Continuer ?'))
          throw new LinkError('Publication annulée. Aucun nouveau lien créé.')
      }
      catch(reason){throw new LinkError(reason.message)}
      const link=await session.shareLink(ids,{expectedRevision,paged,
        resumeTable:expires=>confirm('Reprendre les pages vérifiées de la même sélection ? Échéance le '+new Date(expires).toLocaleString('fr-FR')+'. Annuler démarre une nouvelle génération.'),
        ...(viaRelay?{origin:route.origin}:{}),webBase:route.webBase,ttl:ttl.value==='permanent'?null:ttl.value==='custom'?60*$('link-custom').valueAsNumber:Number(ttl.value),phrase,signal:task.signal,
        onProgress:({done,total})=>{
          if(linkTask===task) $('link-status').textContent='Préparation · '+done+' / '+total
        }})
      if(task.signal.aborted || session.locked){
        await revokeShare(session,link)
        return
      }
      if(!sharedLinks.has(session)) sharedLinks.set(session,new Map())
      const links=sharedLinks.get(session)
      links.set(link.id,{...link,label:summary,ids:link.ids??ids})
      const stored=await saveHistory(session)
      let message=stored?'':'Lien créé. Enregistrement local non confirmé. Réessayez l’enregistrement ou retirez l’accès avant de quitter.'
      if(replace && stored && !task.signal.aborted && !session.locked){
        try{
          await revokeShare(session,previous)
          links.delete(previous.id)
          void saveHistory(session)
          message='Ancien lien révoqué. '+remainingAccess(previous)
        }catch{message='Nouveau lien créé. La révocation de l’ancien lien reste à confirmer.'}
      }
      if(task.signal.aborted || current!==session) return
      updateLinks()
      showLinks()
      $('link-list').value=link.id
      selectLink()
      qr('link-qr',accessCode(link.url))
      $('link-status').textContent=message+($('link-qr').hidden?' QR indisponible. Téléchargez le fichier .guuu.':'')
      $('link-code').focus()
    }catch(reason){
      if(linkTask===task) $('link-status').textContent=session.shareRevision!==expectedRevision?outdated:
        reason instanceof LinkError?reason.message:'Création non confirmée. Vérifiez la connexion et l’historique des liens avant de réessayer.'
    }finally{
      if(linkTask===task){
        linkTask=null
        $('link-form').inert=false
        $('link-create').disabled=session.shareRevision!==expectedRevision
        $('link-close').textContent='Fermer'
        if(!$('link-form').hidden){
          $('link-status').focus({preventScroll:true})
          $('link-status').scrollIntoView({block:'center'})
        }
      }
    }
  }
  if(!$('link-dialog').open) $('link-dialog').showModal()
  $('link-ttl').onchange()
  $('link-dialog').scrollTop=0
  $('link-title').focus({preventScroll:true})
}

// Un partage reçu ne passe jamais par activate(), les profils ou le journal du Drive.
let guestRequest, guestSession, guestDownload, guestExpiry
function clearGuest(){
  $('keep-guest').hidden=true
  $('keep-guest').onclick=null
  $('keep-status').textContent=''
  desktopAction('guest')
  clearTimeout(guestExpiry)
  const session=guestSession
  if(session){
    for(const url of backupUrls) URL.revokeObjectURL(url)
    backupUrls.clear()
  }
  guestSession=null
  guestRequest?.abort()
  guestDownload?.abort()
  guestRequest=guestDownload=null
  session?.lock()
  $('guest').hidden=$('guest-form').hidden=$('guest-play').hidden=true
  $('guest-form').reset()
  $('guest-form').onsubmit=$('guest-play').onclick=null
  $('pub-copy').hidden=true
  $('pub-copy').onclick=null
  $('guest-info').textContent=$('guest-status').textContent=''
  $('guest-library').hidden=$('guest-cancel').hidden=true
  $('guest-search').value=''
  for(const id of ['guest-files','guest-sections','guest-filter','guest-sort','guest-crumbs','guest-pages','guest-count']) $(id).replaceChildren()
  for(const id of ['guest-up','guest-all','guest-clear','guest-zip','guest-cancel']) $(id).onclick=null
  $('guest-search').oninput=$('guest-filter').onchange=$('guest-sort').onchange=null
}
const received=[]
$('guest-close').onclick=()=>{
  if(!current) return lock(true)
  clearGuest()
  void closeViewer().catch(()=>{})
  $('drive').hidden=$('refresh').hidden=false
}
async function openGuest(fragment,phrase='',incoming){
  if(guestRequest) return
  $('access').hidden=true
  $('guest').hidden=false
  $('guest-form').hidden=true
  $('guest-form').onsubmit=null
  $('guest-phrase').value=''
  $('guest-status').textContent='Ouverture du partage…'
  const request=guestRequest=new AbortController()
  try{
    const ready=prepareViewer()
    const session=fragment.startsWith('#pub1=')?
      await (await import('./pub-ui.js')).guest(fragment,phrase,request.signal):
      await openLink(fragment,phrase,request.signal,async url=>{
      if(request.signal.aborted) return false
      return confirm('Ce partage utilise un stockage tiers. La lecture ou le téléchargement révélera votre adresse IP à '+new URL(url).origin+'. Autoriser cette connexion ?')
    },incoming)
    await ready
    if(request.signal.aborted){ session.lock();return }
    const owner=current, profile=localSessions.get(owner)
    const summary={expires:session.expires,count:session.entries.length,checked:Date.now()}
    if(profile && canShare() && (routeStorage || location.protocol==='https:') && incoming?.original){
      $('keep-guest').hidden=false
      $('keep-guest').onclick=async()=>{
        if(guestSession!==session || session.signal.aborted || owner!==current ||
          !confirm('Enregistrer ce lien chiffré dans ce profil ? Il peut conférer l’accès aux fichiers. La phrase ne sera pas enregistrée.')) return
        try{
          await owner.receivedLinks(profile.id,{...summary,url:incoming.original})
          if(guestSession===session){
            $('keep-guest').hidden=true
            $('keep-status').textContent='Accès conservé dans ce profil.'
          }
        }catch{
          if(guestSession===session) $('keep-status').textContent='Accès non enregistré. Vérifiez le stockage et la limite de vingt accès.'
        }
      }
    }
    if(session.autonomous){
      const address=incoming?.original || location.origin+location.pathname+fragment
      $('pub-copy').hidden=false
      $('pub-copy').onclick=()=>navigator.clipboard.writeText(address).catch(()=>{$('guest-status').textContent='Copie impossible.'})
    }
    fragment=phrase=''
    guestSession=session
    received.unshift({...summary,owner,origin:incoming?.origin,direct:incoming?.direct})
    received.length=Math.min(20,received.length)
    const expire=()=>{
      if(guestSession!==session) return
      clearGuest()
      void closeViewer().catch(()=>{})
      $('guest').hidden=false
      $('guest-status').textContent=session.autonomous?'Accès interrompu. Rouvrez le lien pour vérifier la version.':session.revoked?
        'Lien révoqué. Lecture et transferts GUUU interrompus ici. Vérifiez les téléchargements déjà transmis au système.':
        'Partage expiré ou fermé.'
    }
    if(session.signal.aborted || session.expires<=Date.now()) return expire()
    session.signal.addEventListener('abort',expire,{once:true})
    if(!session.autonomous) guestExpiry=setTimeout(expire,session.expires-Date.now())
    try{renderGuest(session)}
    catch{clearGuest();$('guest').hidden=false;$('guest-status').textContent='Structure du partage invalide.'}
  }catch(reason){
    if(request.signal.aborted) return
    guestRequest=null
    $('guest-status').textContent=reason instanceof LinkError?reason.message:'Impossible d’ouvrir ce partage. Vérifiez le lien et sa validité.'
    if(reason.code==='phrase'){
      $('guest-status').textContent=phrase?'Phrase incorrecte ou lien invalide.':'Saisissez la phrase transmise par la personne qui partage ces fichiers.'
      $('guest-form').hidden=false
      $('guest-form').onsubmit=event=>{
        event.preventDefault()
        void openGuest(fragment,$('guest-phrase').value,incoming)
      }
      $('guest-phrase').focus()
    }
  }
}
function renderGuest(session){
  const tree=guestSelection(session), entries=session.entries
  // Distinguish shared siblings and their descendants without changing paths or ZIP names.
  const groups=new Map(), labels=new Map()
  for(const entry of entries){
    const key=JSON.stringify([entry.parent,entry.name.normalize('NFC').toLowerCase()])
    if(!groups.has(key)) groups.set(key,[])
    groups.get(key).push(entry)
  }
  for(const siblings of groups.values()){
    siblings.sort((a,b)=>a.id.localeCompare(b.id))
    siblings.forEach((entry,index)=>labels.set(entry.id,entry.name+(siblings.length>1?' · '+(index+1)+'/'+siblings.length:'')))
  }
  const globalView=()=>!!(search.value.trim() || filter.value)
  function displayName(entry){
    const name=labels.get(entry.id)
    if(!entry.parent || (section==='Dossiers' && !globalView())) return name
    return [...tree.breadcrumbs(entry.parent).map(item=>labels.get(item.id)),name].join(' / ')
  }
  const files=entries.filter(item=>!item.folder).length, folders=entries.length-files
  const status=$('guest-status'), search=$('guest-search'), sort=$('guest-sort'), filter=$('guest-filter')
  const sections=['Dossiers','Musique','Vidéos','Images','Documents','Autres']
  let section='Dossiers', parent='', selected=new Set(), visible=[], queue=[]
  const alive=()=>guestSession===session && !session.signal.aborted && Date.now()<session.expires
  const pageSize=100
  status.textContent=''
  $('guest-library').hidden=false
  $('guest-info').textContent=files+(files===1?' fichier':' fichiers')+
    (folders?' · '+folders+(folders===1?' dossier':' dossiers'):'')+' · '+expiry(session)
  const rank=new Map(entries.map(({id},index)=>[id,index]))
  if(!folders) sort.add(new Option('Ordre du partage','shared'))
  const ordered=list=>sort.value==='shared'?list.sort((a,b)=>rank.get(a.id)-rank.get(b.id)):list
  const denied=id=>session.isDenied?.(id)
  const refusal='Accès au fichier refusé. Demandez un nouveau partage au propriétaire.'
  for(const option of $('sort').options){
    if(!option.value.startsWith('played-')) sort.add(new Option(option.text,option.value))
  }
  filter.add(new Option('Tous',''))
  for(const name of sections){
    filter.add(new Option(name,name))
    $('guest-sections').append(button(name,()=>navigateGuest(name)))
  }
  function navigateGuest(name,folder=''){
    if(!alive()) return
    section=name
    parent=folder
    search.value=filter.value=''
    refresh()
  }
  function play(entry,list){
    if(!alive() || !entry) return
    if(denied(entry.id)){status.textContent=refusal;actions();return}
    if(!list.some(item=>item.id===entry.id)) return
    void preview(session,entry,list).catch(()=>{
      if(alive()) status.textContent='Lecture impossible. Essayez le téléchargement.'
    })
  }
  async function transfer(entry){
    if(!alive() || guestDownload || (entry && selected.size && !selected.has(entry.id))) return
    if(entry?denied(entry.id):tree.files(selected).some(file=>denied(file.id))){status.textContent=refusal;return}
    if(entry && entry.size>256*1024**2 && !window.showSaveFilePicker){
      status.textContent='Au-delà de 256 Mio, utilisez un navigateur permettant d’enregistrer directement sur le disque.'
      return
    }
    const task=guestDownload=new AbortController()
    $('guest-cancel').hidden=false
    status.textContent='Téléchargement en cours…'
    actions()
    try{
      if(entry) await download(session,entry,task)
      else{
        const {signal}=task
        const archive=await tree.zip([...selected],{signal,progress:(done,total)=>{
          if(alive()) status.textContent='Archive ZIP · '+size(done)+' / '+size(total)
        }})
        signal.throwIfAborted()
        if(alive()) saveBackup(archive,'GUUU-partage.zip')
      }
      if(alive()) status.textContent=''
    }catch(reason){
      if(alive()) status.textContent=reason.code==='denied' || (entry && denied(entry.id))?refusal:task.signal.aborted || reason.name==='AbortError'?'Téléchargement annulé.':
        reason instanceof ExportError?reason.message:entry?downloadFailure(reason):'Téléchargement impossible. Vérifiez la connexion et la validité du lien.'
    }finally{
      if(guestDownload===task){
        guestDownload=null
        $('guest-cancel').hidden=true
        if(alive()) actions()
      }
    }
  }
  function actions(){
    const ids=selected.size?selected:tree.selectAll(visible)
    const expanded=tree.files(ids)
    queue=ordered(filterQueue(expanded)).filter(file=>!denied(file.id))
    $('guest-play').hidden=!queue.length
    $('guest-play').textContent=selected.size?'Lire la sélection':queue.length===1?'Ouvrir':'Lire la liste'
    $('guest-all').disabled=!visible.length || selected.size===visible.length
    $('guest-clear').hidden=$('guest-zip').hidden=!selected.size
    $('guest-clear').disabled=!selected.size
    $('guest-zip').disabled=!selected.size || !!guestDownload
    $('guest-count').textContent=selected.size?selected.size+(selected.size===1?' sélection':' sélections')+' · '+expanded.length+(expanded.length===1?' fichier':' fichiers'):
      visible.length?visible.length+(visible.length===1?' élément':' éléments'):search.value || filter.value || section!=='Dossiers'?'Aucun résultat':'Ce dossier est vide.'
    for(const row of $('guest-files').children){
      const checked=selected.has(row.dataset.id)
      row.querySelector('input').checked=checked
      row.classList.toggle('guest-selected',checked)
      const downloadButton=row.querySelector('.guest-download')
      if(downloadButton) downloadButton.disabled=!!guestDownload || (!!selected.size && !checked)
      const open=row.querySelector('.guest-open')
      if(open) open.disabled=!!selected.size && !checked
    }
  }
  function guestRow(entry){
    const row=document.createElement('li')
    row.dataset.id=entry.id
    const label=text('label','','guest-check'), checkbox=document.createElement('input')
    checkbox.type='checkbox'
    const title=displayName(entry)
    checkbox.setAttribute('aria-label','Sélectionner '+title)
    checkbox.onchange=()=>{
      if(!alive()) return
      if(checkbox.checked) selected.add(entry.id)
      else selected.delete(entry.id)
      actions()
    }
    label.append(checkbox)
    row.append(label)
    if(entry.folder){
      row.append(button(title,()=>navigateGuest('Dossiers',entry.id),'guest-folder'))
    }else{
      const name=text('span',title)
      name.append(text('small',size(entry.size)))
      row.append(name)
      if(files>1 && filterQueue([entry]).length) row.append(button('Ouvrir',()=>play(entry,queue),'guest-open'))
      row.append(button('Télécharger',()=>void transfer(entry),'guest-download'))
    }
    return row
  }
  function page(offset){
    if(!alive()) return
    const start=offset, end=Math.min(start+pageSize,visible.length)
    $('guest-files').replaceChildren(...visible.slice(start,end).map(guestRow))
    const pages=$('guest-pages')
    pages.replaceChildren()
    if(visible.length>pageSize){
      if(start) pages.append(button('Précédents',()=>page(start-pageSize)))
      pages.append(text('span',(start+1)+' – '+end+' sur '+visible.length))
      if(end<visible.length) pages.append(button('Suivants',()=>page(end)))
    }
    actions()
  }
  function refresh(keep=false){
    if(!alive()) return
    if(!keep) selected.clear()
    const global=globalView()
    visible=ordered(tree.list({section:global?'Dossiers':section,global,parent,query:search.value,sort:sort.value==='shared'?'name-asc':sort.value,filter:filter.value}))
    for(const tab of $('guest-sections').children) tab.setAttribute('aria-pressed',String(!global && tab.textContent===section))
    const path=tree.breadcrumbs(parent)
    const crumbs=$('guest-crumbs')
    $('guest-path').hidden=!global && (section!=='Dossiers' || !parent)
    crumbs.replaceChildren(button('Racine',()=>navigateGuest('Dossiers')))
    if(!global) for(const item of path) crumbs.append(button(labels.get(item.id),()=>navigateGuest('Dossiers',item.id)))
    else crumbs.append(text('span','Tout le partage'))
    crumbs.lastElementChild.setAttribute('aria-current','page')
    $('guest-up').disabled=!parent && !search.value && !filter.value
    $('guest-up').onclick=()=>global?navigateGuest(section,parent):navigateGuest('Dossiers',path.at(-1)?.parent || '')
    page(0)
  }
  search.oninput=filter.onchange=()=>refresh()
  sort.onchange=()=>refresh(true)
  $('guest-play').onclick=()=>play(queue[0],queue)
  $('guest-all').onclick=()=>{if(alive()){selected=tree.selectAll(visible);actions()}}
  $('guest-clear').onclick=()=>{if(alive()){selected.clear();actions()}}
  $('guest-zip').onclick=()=>{if(selected.size) void transfer()}
  $('guest-cancel').onclick=()=>guestDownload?.abort()
  refresh()
}
let pasteGeneration=0
function closePasteLink(){
  $('restore-context').hidden=true
  $('route-file').hidden=true
  $('route-file').onclick=null
  pasteGeneration++
  $('saved-received').replaceChildren()
  $('received-list').replaceChildren()
  $('paste-preview').textContent=''
  $('paste-link-dialog').close()
  $('paste-link-form').reset()
  $('paste-link-status').textContent=''
}
async function inspectIncoming(url){
  if(typeof url==='string' && /^(?:https:\/\/[^?#]+)?#pub1=/.test(url)){
    const fragment=url.slice(url.indexOf('#'))
    const {publicationOrigin}=await import('./publication.js')
    return {fragment,origin:publicationOrigin(fragment),webBase:url.slice(0,url.indexOf('#')),kind:'link'}
  }
  return inspectLegacy(url)
}
function dispatchLink(fragment,incoming){
  linkReceived=true
  localView(false)
  if(fragment.startsWith('#pub1=')){
    void openGuest(fragment,'',{original:(incoming.webBase || location.origin+location.pathname)+fragment})
  }else if(fragment.startsWith('#link=')){
    if(!incoming || incoming.fromPage) desktopAction('guest',fragment,incoming?.webBase)
    void openGuest(fragment,'',incoming)
  }else receiveAccess(fragment,login,incoming)
}
function confirmIncoming({origin,webBase,direct,fragment}){
  if(fragment.startsWith('#pub1=')) return true // guest() confirms before the first request.
  if(direct) return fragment.startsWith('#pair=') ||
    confirm('Ouvrir ce partage directement sur le stockage S3 '+origin+' ? Ce serveur verra votre adresse IP. Continuez uniquement si vous reconnaissez cette adresse.')
  return confirm((webBase?'Site d’émission · '+webBase+'\n':'')+'Contacter le service de partage avancé '+origin+' ? Il verra votre adresse IP. Continuez uniquement si vous lui faites confiance.')
}
function dispatchParsed({fragment,origin,webBase,direct},fromPage=false){
  dispatchLink(fragment,{origin,webBase,direct,confirmed:!direct || fragment.startsWith('#link='),fromPage})
}
async function acceptIncoming(url,fromPage=false){
  const ticket=generation
  try{
    const link=await inspectIncoming(url)
    if(ticket!==generation) return
    if(waiting || !availableForLink() || hasSecretInput() || $('paste-link-dialog').open) return queueIncoming(url,link)
    if(!confirmIncoming(link)) return error('Ouverture annulée. Aucun accès au partage.')
    dispatchParsed(link,fromPage)
  }catch{error('Lien GUUU invalide ou expiré. Demandez le code ou le lien original complet.')}
}
function dispatchPageLink(fragment){
  linkReceived=true
  if(fragment.startsWith('#pub1=')){localView(false);void openGuest(fragment);return}
  try{void acceptIncoming(pageAddress(fragment),true)}
  catch{error('Lien GUUU invalide. Vérifiez le site et le chemin du lien original.')}
}
function availableForLink(){
  return !current && !pending && !accounts.size && !busy && !$('access').hidden &&
    !$('login').inert && $('access').getAttribute('aria-busy')!=='true' &&
    !document.querySelector('dialog[open]:not(#paste-link-dialog)')
}
function receivedLabel(item){
  return (item.expires<=Date.now()?'Expiré':'Lecture · état actuel inconnu')+' · '+item.count+' élément(s) · '+
    expiry(item)+' · '+(item.direct?'S3 direct':'Relais')+' · '+(item.origin||'origine du lien')+
    ' · Vérifié le '+new Date(item.checked).toLocaleString('fr-FR')
}
async function showPaste(){
  if(busy) return
  const owner=current, profile=localSessions.get(owner), ticket=++pasteGeneration
  const recent=received.filter(item=>item.owner===owner)
  $('received-list').replaceChildren(...recent.map(item=>text('li',receivedLabel(item))))
  if(!recent.length) $('received-list').append(text('li','Aucun partage ouvert dans cette session.'))
  $('forget-received').hidden=true
  $('view-sent').hidden=!canShare()
  $('paste-link-dialog').showModal()
  if(!profile || !canShare() || (!routeStorage && location.protocol!=='https:')) return
  try{
    const rows=await owner.receivedLinks(profile.id)
    if(ticket!==pasteGeneration || owner!==current || owner.locked) return
    $('forget-received').hidden=!rows.length
    for(const row of rows){
      const route=parseLink(row.url)
      const li=text('li',receivedLabel({...row,...route}))
      const button=text('button','Vérifier et rouvrir')
      button.type='button'
      button.disabled=row.expires<=Date.now()
      button.onclick=()=>{
        if(owner!==current || owner.locked || row.expires<=Date.now()) return
        pasted.value=row.url
        pasted.oninput()
        pasted.focus()
      }
      li.append(button)
      $('saved-received').append(li)
    }
  }catch{
    if(ticket===pasteGeneration && owner===current){
      $('forget-received').hidden=false
      $('paste-link-status').textContent='Accès conservés illisibles sur cet appareil.'
    }
  }
}
$('forget-received').onclick=async()=>{
  const profile=localSessions.get(current)
  if(!profile || !confirm('Oublier les accès reçus de ce profil sur cet appareil ? Les liens restent valides.')) return
  try{
    const owner=current
    await owner.forgetReceived(profile.id)
    if(owner!==current) return
    $('saved-received').replaceChildren()
    $('forget-received').hidden=true
  }catch{$('paste-link-status').textContent='Effacement non confirmé.'}
}
$('received-clear').onclick=()=>{
  for(let i=received.length-1;i>=0;i--) if(received[i].owner===current) received.splice(i,1)
  $('received-list').replaceChildren()
}
$('open-link-access').onclick=$('open-link-drive').onclick=showPaste
const pasted=$('paste-link-url')
function candidate(){
  const raw=pasted.value.trim()
  const base=$('original-base').value.trim()
  return !$('restore-context').hidden && base?restoreContext(raw,base):raw
}
$('original-base').oninput=()=>void inspectPaste()
async function inspectPaste(file,scan=false){
  const revision=++pasteGeneration
  $('route-file').hidden=true
  $('route-file').onclick=null
  const info=$('paste-preview')
  info.textContent=$('paste-link-status').textContent=''
  if(file){pasted.value=$('original-base').value='';$('restore-context').hidden=true}
  if(file && !scan && !accessImport){
    info.textContent=$('access-import-off').textContent
    return
  }
  const raw=pasted.value.trim()
  if(!file && !raw) return
  if(!file && /^(?:https:\/\/[^?#]+)?#pub1=/.test(raw)){
    info.textContent='Partage autonome · vérifiez le relais lors de l’ouverture.'
    return
  }
  try{
    if(file && !scan){
      const kind=await guuuKind(file)
      if(revision!==pasteGeneration) return
      if(fileRoutes[kind]) return offerFile(kind,file,revision)
      if(kind!=='access') throw Error()
    }
    if(revision!==pasteGeneration) return
    const url=scan?await readQR(file):file?await decodeAccessFile(file):candidate()
    const link=await inspectIncoming(url)
    if(revision!==pasteGeneration) return
    if(file) pasted.value=url
    info.textContent=(link.kind==='pair'?'Association d’appareil · Vérifiez la provenance et comparez les codes sur les deux appareils':link.fragment.startsWith('#link=')?'Lecture · sélection partagée':'Accès à retirer · droits à vérifier')+
      ' · Émetteur non vérifié · '+(link.direct?'Stockage ':'Service de partage avancé ')+link.origin+
      (link.storage && link.storage!==link.origin?' · Stockage '+link.storage:'')+
      (link.kind==='link' && protectedLink(url)?' · Phrase requise':'')+
      (link.expires?' · '+expiry(link):' · Échéance à vérifier après ouverture')
  } catch {
    if(revision!==pasteGeneration) return
    if(!file && /^(?:https:\/\/[^?#]+)?#(?:link|access|pair)=/.test(raw)) $('restore-context').hidden=false
    info.textContent=!file?'Lien GUUU invalide. Copiez le lien HTTPS complet avec son adresse d’origine ou demandez un nouveau code.':scan?
      'Lecture du QR impossible. Collez le lien privé ou choisissez le fichier d’accès.':
      'Fichier invalide ou incompatible. Utilisez un fichier d’accès GUUU ou collez le lien.'
  }
}
pasted.addEventListener('paste',event=>{
  const text=event.clipboardData?.getData('text/plain')
  if(text && (text.length>2712 || /[\r\n]/.test(text))){
    event.preventDefault()
    pasted.value=''
    pasteGeneration++
    $('paste-preview').textContent='Code trop long ou sur plusieurs lignes. Copiez uniquement le code complet.'
  }
})
pasted.oninput=()=>{
  $('original-base').value=''
  $('restore-context').hidden=true
  void inspectPaste()
}
for(const id of ['paste-link-file','paste-link-scan']) $(id).onchange=()=>{
  const file=$(id).files[0]
  $(id).value=''
  if(file && !$(id).disabled) void inspectPaste(file,id==='paste-link-scan')
}
async function enableQRImage(){
  // On Android System WebView 124 even probing formats can crash the host
  // process in the native Google Play services provider, outside JS catch.
  if(location.origin==='https://appassets.androidplatform.net'){
    $('paste-link-scan').disabled=true
    $('qr-android-help').hidden=false
    return
  }
  try{
    if(!window.BarcodeDetector?.getSupportedFormats || !window.createImageBitmap) return
    const formats=await BarcodeDetector.getSupportedFormats()
    $('paste-link-scan').parentElement.hidden=!formats.includes('qr_code')
  }catch{ /* Image scanning is optional. Pasting stays available. */ }
}
void enableQRImage()
$('paste-link-form').ondragover=e=>e.preventDefault()
$('paste-link-form').ondrop=e=>{
  e.preventDefault()
  e.stopPropagation()
  if(e.dataTransfer.files.length===1) void inspectPaste(e.dataTransfer.files[0])
}
$('paste-link-close').onclick=closePasteLink
$('paste-link-dialog').oncancel=e=>{e.preventDefault();closePasteLink()}
$('paste-link-form').onsubmit=async event=>{
  event.preventDefault()
  const status=$('paste-link-status')
  const connected=current && !busy && !$('drive').hidden
  if(!connected && !availableForLink()){
    status.textContent='Terminez l’opération et verrouillez les comptes ouverts avant de continuer.'
    return
  }
  let link,original
  const revision=++pasteGeneration, ticket=generation
  try{
    const raw=pasted.value.trim()
    if(/^(?:https:\/\/[^?#]+)?#pub1=/.test(raw)){
      closePasteLink()
      if(connected) $('drive').hidden=$('refresh').hidden=true
      void openGuest(raw.slice(raw.indexOf('#')),'',{original:raw})
      return
    }
    original=candidate()
    link=await inspectIncoming(original)
    if(revision!==pasteGeneration || ticket!==generation || busy || !$('paste-link-dialog').open ||
      !(connected?current && !$('drive').hidden:availableForLink())) return
  }
  catch{
    if(revision!==pasteGeneration || ticket!==generation) return
    pasteGeneration++
    $('paste-preview').textContent=$('paste-link-url').value=''
    status.textContent='Lien GUUU invalide. Copiez le lien HTTPS complet avec son adresse d’origine ou demandez un nouveau code.'
    return
  }
  if(connected && !link.fragment.startsWith('#link=')){
    if(!queueIncoming(original,link)) return
    closePasteLink()
    return
  }
  if(!confirmIncoming(link)) return
  closePasteLink()
  if(connected){
    $('drive').hidden=$('refresh').hidden=true
    void openGuest(link.fragment,'',{...link,original,confirmed:true})
    return
  }
  dispatchParsed(link)
}
window.guuuReceiveLink=url=>{
  if(location.origin!=='https://appassets.androidplatform.net' || window!==window.top) return false
  try{
    if(!url.startsWith('https://guuu.fr/s/#')) return false
    const link=url.startsWith('https://guuu.fr/s/#pub1=')?{fragment:url.slice(url.indexOf('#'))}:parseLink(url)
    if(waiting || !availableForLink() || $('paste-link-dialog').open || hasSecretInput()){
      // Android expects a synchronous receipt. Only acknowledge a request
      // retained in this window. Full validation precedes any action.
      return queueIncoming(url,link)
    }
    void acceptIncoming(url)
    return true
  }catch{error('Lien GUUU invalide.');return false}
}
let waiting, waitingTimer, waitingRevision=0
function discardWaiting(){
  waitingRevision++
  waiting=undefined
  clearTimeout(waitingTimer)
  $('waiting-link').hidden=true
}
window.addEventListener('pagehide',discardWaiting)
$('discard-link').onclick=discardWaiting
$('defer-link').onclick=()=>{
  $('waiting-message').textContent='Demande en attente dans cette fenêtre. Reprenez-la après l’opération. Un rechargement l’effacera.'
  $('defer-link').hidden=true
}
function pageAddress(fragment){
  if(location.search) throw Error()
  if(fragment.startsWith('#pub1=')) return location.origin+location.pathname+fragment
  if(fragment.startsWith('#code=')){
    if(!/^#code=GUUU[12][.][A-Za-z0-9_-]+$/.test(fragment)) throw Error()
    return fragment.slice(6)
  }
  if(!/^#(pair|link)=s3[.]/.test(fragment) && !fragment.includes('.v2.')) return defaultOrigin()+'/s/'+fragment
  let base=location.origin+location.pathname.replace(/\/index\.html$/,'/')
  if(base==='https://guuu.fr/portable/') base='https://guuu.fr/s/'
  if(location.search || parseLink(base+fragment).webBase!==base) throw Error()
  return base+fragment
}
function hasSecretInput(){
  return [...document.querySelectorAll('#access input[type=password]')].some(field=>field.value)
}
function queueIncoming(url,link){
  if(waiting===url) return true
  if(waiting && !confirm('Remplacer la demande en attente ?')) return false
  discardWaiting()
  waiting=url
  const revision=waitingRevision
  waitingTimer=setTimeout(discardWaiting,600000)
  $('waiting-link').hidden=$('defer-link').hidden=false
  $('resume-link').disabled=true
  $('waiting-message').textContent='Vérification locale du lien…'
  inspectIncoming(url).then(checked=>{
    if(revision!==waitingRevision) return
    if(checked.fragment!==link.fragment) throw Error()
    if(checked.expires){
      clearTimeout(waitingTimer)
      waitingTimer=setTimeout(discardWaiting,Math.min(600000,checked.expires-Date.now()))
    }
    $('resume-link').disabled=false
    $('waiting-message').textContent='Lien reçu · '+({link:'lecture invitée',pair:'association',access:'activation'})[checked.kind]+'. Conservation temporaire dans cette fenêtre uniquement.'
  }).catch(()=>{
    if(revision===waitingRevision){discardWaiting();error('Lien invalide ou expiré. Rouvrez le lien original.')}
  })
  return true
}
async function stagePageLink(fragment){
  const revision=waitingRevision
  try{
    const url=pageAddress(fragment)
    const link=await inspectIncoming(url)
    if(revision===waitingRevision) queueIncoming(url,link)
  }catch{if(revision===waitingRevision) error('Lien invalide ou expiré. Rouvrez le lien original.')}
}
$('resume-link').onclick=async()=>{
  const url=waiting,revision=waitingRevision
  if(!url || busy || document.querySelector('dialog[open]')) return
  try{
    const link=await inspectIncoming(url)
    if(revision!==waitingRevision || busy || document.querySelector('dialog[open]')) return
    if(current && !$('drive').hidden && link.kind==='link' && canLeaveDrive()){
      discardWaiting()
      showPaste()
      pasted.value=url
      void inspectPaste()
      return
    }
    if(current && !$('drive').hidden && link.kind!=='link'){
      if(renewingAccess || !canLeaveDrive() || [...accounts.values()].some(({session})=>queues.get(session)?.jobs.some(job=>job.execute))){
        $('waiting-message').textContent='Terminez les transferts et les opérations en cours avant de changer de compte.'
        return
      }
      if(!confirm('Verrouiller les comptes ouverts ('+accounts.size+') et continuer avec cette demande ?')) return
      const ticket=await explicitLock(true,false,url)
      if(ticket!==generation || waiting) return
      let fresh
      try{fresh=await inspectIncoming(url)}catch{error('Lien invalide ou expiré.');return}
      if(ticket===generation && !waiting && availableForLink() && !hasSecretInput() && confirmIncoming(fresh)) dispatchParsed(fresh)
      return
    }
    if(!availableForLink() || hasSecretInput()){
      $('waiting-message').textContent='Terminez la saisie ou l’opération en cours. Un verrouillage efface la demande. Rouvrez ensuite le lien original.'
      return
    }
    discardWaiting()
    if(confirmIncoming(link)) dispatchParsed(link)
  }catch{if(revision===waitingRevision){discardWaiting();error('Lien invalide ou expiré.')}}
}
window.addEventListener('hashchange',()=>{
  const fragment=takeLink()
  if(!fragment) return
  if(waiting || !availableForLink() || document.querySelector('dialog[open]') || hasSecretInput()){
    void stagePageLink(fragment)
    return
  }
  dispatchPageLink(fragment)
})
// A native launch contains no ticket. The clipboard remains under user control.
window.guuuOpenPaste=()=>{
  if($('paste-link-dialog').open){pasted.focus();return true}
  if(busy || document.querySelector('dialog[open]') ||
      !(availableForLink() || (current && !$('drive').hidden))) return false
  linkReceived=true
  void showPaste()
  pasted.focus()
  return true
}
if(initialLink){
  dispatchPageLink(initialLink)
  initialLink=''
}else if(windowsProfiles?.paste || (nativeKeyring && window.guuuPasteOnStart===true)){
  window.guuuPasteOnStart=false
  window.guuuOpenPaste()
  void refreshLocal(false)
}else if(!location.hash && !location.search) void refreshLocal(true)

// Ce choix local ne fait partie ni des profils ni des préférences synchronisées.
function closeOrigin(){
  $('link-origin-dialog').close()
  $('link-origin-form').reset()
  $('link-relay-advanced').open=false
  $('link-origin-status').textContent=''
  $('link-origin').removeAttribute('aria-invalid')
  $('link-relay').removeAttribute('aria-invalid')
}
function routeLabel(route){
  return (route.launchBase?'Site · '+route.launchBase:'Code uniquement')+' — '+(route.origin?'Relais · '+route.origin:'Aucun relais')
}
function displayOrigin(){
  let route, fallback
  try{route=newLinkRoute()}catch{}
  try{fallback=defaultLinkRoute()}catch{}
  $('link-scope').textContent=(localSessions.get(current)?'Pour ce profil sur cet appareil. ':'Pour les profils sans préférence sur cet appareil. ')+
    'Les demandes reçues gardent leur destination. '+(routeStorage || location.protocol==='https:'?'':'Choix valable pour cette fenêtre uniquement.')
  $('link-origin').value=route?.launchBase||''
  $('link-relay').value=route?.origin||''
  $('link-origin-current').textContent=route?routeLabel(route):'Réglage illisible. Corrigez-le ou rétablissez les réglages par défaut.'
  $('link-origin-default').textContent=fallback?'Par défaut · '+routeLabel(fallback):'Ce site ne fournit pas d’adresse publique compatible.'
  $('link-origin-reset').disabled=!fallback
  $('link-origin-relay').hidden=!route?.requiresConsent
  $('link-origin-relay').textContent=route?.requiresConsent?'Aucun relais choisi. Le partage direct reste disponible.':''
}
function openOrigin(){
  $('pub-settings').hidden=!canShare()
  $('pub-settings').onclick=()=>{closeOrigin();void publications()}
  displayOrigin()
  $('link-origin-dialog').showModal()
}
async function saveOrigin(reset){
  const site=$('link-origin'), relay=$('link-relay'), result=$('link-origin-status')
  site.removeAttribute('aria-invalid')
  relay.removeAttribute('aria-invalid')
  const relayValue=relay.value.trim()
  let route, field=site
  try{
    if(reset) route=defaultLinkRoute()
    else{
      const base=site.value.trim()?validateLaunchBase(site.value.trim()):''
      field=relay
      route=newLinkRoute(base,relayValue)
    }
  }catch{
    if(field===relay) $('link-relay-advanced').open=true
    field.setAttribute('aria-invalid','true')
    field.focus()
    result.textContent=field===site?'Adresse invalide. Utilisez un site HTTPS public à la racine ou dans un dossier terminé par /.':'Service de partage avancé invalide. Saisissez un domaine public en HTTPS sans port, chemin ni paramètres.'
    return
  }
  if(!confirm(routeLabel(route)+'\nAppliquer ces réglages aux prochaines créations ? Les échanges directs passent par S3. Tout recours au service de partage avancé nécessitera votre accord.')){
    result.textContent='Modification annulée.'
    return
  }
  if(reset) resetLinkOrigin()
  else setLinkRoute(route.launchBase,relayValue)
  if(routeStorage){
    const session=current
    $('link-origin-form').inert=true
    try{await persistLinkRoute(reset)}
    finally{$('link-origin-form').inert=false}
    if(session!==current || !$('link-origin-dialog').open) return
  }
  displayOrigin()
  result.textContent=(reset?'Configuration par défaut rétablie.':'Configuration enregistrée.')+
    (linkOriginPersistent()?'':' Ce choix vaut uniquement pour cette page.')+' La disponibilité du service n’a pas été vérifiée.'
}
$('relay-none').onclick=()=>{$('link-relay').value=''}
$('relay-official').onclick=()=>{$('link-relay').value='https://guuu.fr'}
$('link-origin-access').onclick=$('link-origin-drive').onclick=openOrigin
$('link-origin-form').onsubmit=event=>{event.preventDefault();saveOrigin(false)}
$('link-origin-reset').onclick=()=>saveOrigin(true)
$('link-origin-close').onclick=closeOrigin
$('link-origin-dialog').oncancel=event=>{event.preventDefault();closeOrigin()}


// Only the HTTPS Web client offers installation. Never persist an incoming
// fragment, a bucket or a temporary desktop server in an OS launcher.
import {webScope,available as registerWebPlayer} from './media-range.js'
if(location.protocol==='https:' && location.hostname!=='appassets.androidplatform.net' &&
   webScope(location.pathname.replace(/index\.html$/,'')) && window.top===window){
  const button=$('install-drive'), standalone=matchMedia('(display-mode: standalone)')
  let prompt
  function reset(){
    button.hidden=true
    prompt=undefined
  }
  window.addEventListener('beforeinstallprompt',event=>{
    if(standalone.matches || !event.isTrusted) return
    event.preventDefault()
    prompt=event
    button.hidden=false
  })
  window.addEventListener('appinstalled',reset)
  standalone.addEventListener('change',()=>{if(standalone.matches) reset()})
  button.onclick=async()=>{
    const choice=prompt
    reset()
    if(!choice) return
    try{await choice.prompt()}
    catch{error('Installation indisponible. Utilisez le menu de votre navigateur.')}
  }
  const manifest=document.createElement('link')
  manifest.rel='manifest'
  manifest.href=new URL('./manifest.webmanifest',location.href).href
  document.head.append(manifest)
  void registerWebPlayer()
}

// A portable reference pins the envelope, never a transport or a password.
function clearImported(){
  imported=inspectedKit=undefined
  $('kit-restore-actions').hidden=true
  $('kit-restore-confirm').checked=false
  $('kit-restore-tools').open=false
  for(const id of ['kit-restore-file','kit-restore-password','reference-file']) $(id).value=''
  $('kit-status').textContent=$('reference-status').textContent=''
}
function applyReference(identity){
  $('vault-reference').value=identity.prefix
  $('vault-reference').dispatchEvent(new Event('input'))
  imported=identity
  $('reference-status').textContent='Empreinte à vérifier à l’ouverture · '+identity.fingerprint
}
async function ownerFile(id){
  const file=$(id).files[0]
  if(!file || file.size>8192) throw new Error()
  return file.text()
}
$('vault-reference').addEventListener('input',()=>{
  imported=inspectedKit=undefined
  $('kit-restore-actions').hidden=true
  $('reference-status').textContent=''
})
$('existing-vault').addEventListener('toggle',()=>{if(!$('existing-vault').open) clearImported()})
$('kit-restore-file').onchange=()=>{
  inspectedKit=undefined
  $('kit-restore-actions').hidden=true
  $('kit-status').textContent=''
}
$('kit-restore-tools').addEventListener('toggle',()=>{
  if(!$('kit-restore-tools').open) $('kit-restore-password').value=''
})
$('kit-restore-password').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();$('kit-inspect').click()}}
async function readOwnerFile(kit){
  if(busy) return
  const ticket=generation, status=$(kit?'kit-status':'reference-status')
  inspectedKit=undefined
  $('kit-restore-actions').hidden=true
  if(!kit){
    imported=undefined
    $('vault-reference').value=''
  }
  working(true)
  status.textContent='Vérification…'
  try{
    const file=await ownerFile(kit?'kit-restore-file':'reference-file')
    const identity=kit?await inspectOwnerKit(file,$('kit-restore-password').value):await readReference(file)
    if(ticket!==generation) return
    applyReference(identity)
    if(kit){
      inspectedKit=file
      $('kit-restore-confirm').checked=false
      $('kit-restore-actions').hidden=false
      status.textContent='Informations de récupération vérifiées · '+identity.prefix
    }
  }catch{
    if(ticket===generation && kit) $('kit-restore-password').value=''
    if(ticket===generation) status.textContent='Fichier ou mot de passe invalide. Vérifiez le format propriétaire et la taille (8 Kio maximum).'
  }finally{if(ticket===generation) working(false)}
}
$('reference-file').onchange=()=>void readOwnerFile(false)
$('kit-inspect').onclick=()=>void readOwnerFile(true)
$('kit-restore').onclick=async()=>{
  if(busy || !inspectedKit || !$('kit-restore-confirm').checked || !$('password').reportValidity()) return
  const status=$('kit-status')
  let config
  try{config=loginConfig()}catch(reason){status.textContent=reason.message;return}
  if(!config.reference || config.reference!==imported?.prefix) return
  if(!confirm('Restaurer uniquement les métadonnées manquantes sur '+config.url+' sous '+config.reference+' ? Vérifiez que le fournisseur empêche les écrasements conditionnels.')) return
  const ticket=++generation
  working(true)
  connection=new AbortController()
  $('cancel-login').hidden=false
  status.textContent='Restauration et vérification…'
  try{
    await restoreOwnerKit(config,inspectedKit,$('kit-restore-password').value,$('password').value,
      {signal:connection.signal,recover:$('mode').value==='recover',confirm:true})
    if(ticket===generation){
      inspectedKit=undefined
      $('kit-restore-actions').hidden=true
      $('kit-restore-file').value=''
      status.textContent='Informations de récupération restaurées. Saisissez de nouveau votre mot de passe ou votre clé de récupération pour vérifier l’historique des modifications.'
    }
  }catch(reason){
    if(ticket===generation) status.textContent=reason instanceof S3Error?reason.message:'Restauration non confirmée. Vérifiez les secrets et la présence des informations de récupération avant de réessayer.'
  }finally{
    if(ticket===generation){
      $('kit-restore-password').value=$('password').value=''
      $('kit-restore-confirm').checked=false
      $('cancel-login').hidden=true
      connection=undefined
      working(false)
    }
  }
}

function downloadOwner(kit){
  if(busy || current?.access!=='owner' || isOwnerInbox()) return
  const password=$('owner-kit-password').value
  $('owner-kit-password').value=''
  void run(async session=>{
    const data=kit?await exportOwnerKit(session,password):await exportReference(session)
    if(current===session && !session.locked){
      saveBackup(new Blob([data],{type:'application/json'}),kit?'guuu-secours.json':'guuu-reference.json')
      $('owner-status').textContent='Téléchargement demandé. Vérifiez votre copie avant de quitter.'
    }
  })
}
$('owner-reference').onclick=()=>$('owner-reference').select()
$('export-reference').onclick=()=>downloadOwner(false)
$('owner-export').onsubmit=event=>{event.preventDefault();downloadOwner(true)}

const migrationEnabled=()=>globalThis.guuuMigration!==false &&
  document.querySelector('meta[name="guuu-migration"]')?.content==='enabled'
function resetReview(){
  migrationPlan=undefined
  $('migration-plan').textContent=''
  $('migration-review').hidden=true
  $('migration-password').value=''
  $('migration-confirm').checked=$('migration-save').checked=$('migration-recover').checked=false
  $('migration-save').disabled=!rememberEnabled()
}
function clearOwnerTools(){
  migrationTask?.abort()
  migrationTask=undefined
  verifiedCopy?.destination.lock()
  verifiedCopy=undefined
  resetReview()
  $('owner-tools').open=$('migration-controls').open=false
  $('owner-export').reset()
  $('migration-form').reset()
  $('owner-reference').value=''
  $('owner-status').textContent=$('migration-source').textContent=$('migration-status').textContent=''
  $('migration-test').hidden=$('migration-switch').hidden=$('migration-cancel').hidden=true
}
$('migration-fields').oninput=()=>{resetReview();$('migration-status').textContent=''}
$('migration-recover').onchange=()=>{
  $('migration-save').checked=false
  $('migration-save').disabled=!rememberEnabled() || $('migration-recover').checked
}
function cancelMigration(){
  migrationTask?.abort()
  if(verifiedCopy){
    verifiedCopy.destination.lock()
    verifiedCopy=undefined
    $('migration-test').hidden=$('migration-switch').hidden=$('migration-cancel').hidden=true
    $('migration-status').textContent='Source conservée. Aucune copie distante supprimée.'
    working(false)
  }
}
$('migration-cancel').onclick=cancelMigration
function migrationActive(){return !!(migrationTask || verifiedCopy || switchingCopy)}
let switchingCopy=false
// Closing a parent <details> does not toggle the forms nested inside it.
// Clear only draft secrets. Keep preferences, stored profiles and running jobs.
function abandonSettings(panel){
  if(panel.contains($('migration-controls')) && migrationActive()) return
  for(const field of panel.querySelectorAll('input[type="password"]')) field.value=''
  if(panel.contains($('auto-confirm-form')) && !busy) resetSetting()
  if(panel.contains($('migration-controls')) && migrationPlan){
    resetReview()
    $('migration-status').textContent=''
  }
}
for(const panel of document.querySelectorAll('#account-tools .account-category')){
  panel.addEventListener('toggle',()=>{
    if(!panel.open) abandonSettings(panel)
  })
}
for(const panel of [$('migration-controls'),$('category-storage'),$('account-tools')]){
  panel.querySelector('summary').addEventListener('click',event=>{
    if(panel.open && migrationActive()) event.preventDefault()
  })
  panel.addEventListener('toggle',()=>{
    if(panel.open) return
    if(migrationActive()){panel.open=true;return}
    if(panel===$('account-tools')) abandonSettings(panel)
    if(panel===$('migration-controls')){
      $('migration-form').reset()
      resetReview()
      $('migration-status').textContent=''
    }
  })
}
async function migrationAction(copy){
  const source=current, status=$('migration-status')
  if(busy || !migrationEnabled() || source?.access!=='owner' || isOwnerInbox()) return
  if(renewingAccess || !canLeaveDrive() || [...accounts.values()].some(({session})=>queues.get(session)?.jobs.some(job=>job.execute))){
    status.textContent='Attendez la fin des transferts et des renouvellements avant de poursuivre.'
    return
  }
  if(copy && (!migrationPlan || !$('migration-confirm').checked || !$('migration-password').value)){
    status.textContent='Confirmez les vérifications et saisissez le secret du coffre.'
    return
  }
  const task=migrationTask=new AbortController(), {signal}=task
  const ticket=++generation
  working(true)
  error()
  $('migration-cancel').hidden=false
  const report=message=>{if(ticket===generation) status.textContent=message}
  const plan=migrationPlan, password=$('migration-password').value
  const recover=$('migration-recover').checked, save=rememberEnabled() && !recover && $('migration-save').checked
  resetReview()
  let destination
  try{
    const route=normalizeStorage({username:source.coordinates.username,...Object.fromEntries(
      ['url','region','accessKey','secretKey'].map(field=>[field,$('migration-'+field).value]))})
    if(!copy){
      const result=await inspectMigration(source,route,{signal,onProgress:report,accounts})
      signal.throwIfAborted()
      migrationPlan=result
      $('migration-plan').textContent=result.source+' → '+result.target+' · '+result.count+' objets, '+size(result.bytes)+
        ' dont '+result.existing+' objets déjà présents. Copie et vérification intégrale, trafic estimé jusqu’à environ '+size(result.bytes*8)+' hors reprises et frais de requêtes. Accès nécessaires à destination : lister, lire et créer sans écraser. Les droits et liens de partage devront être reconfigurés.'
      $('migration-review').hidden=false
      report(result.resumed?'Reprise détectée. Les objets existants seront relus.':result.persistent?'Relevé de reprise chiffré sur cet appareil.':'Relevé local indisponible. Reprenez par comparaison des inventaires.')
      return
    }
    destination=await migrate(source,route,password,{plan,recover,signal,conditionalVerified:true,onProgress:report})
    signal.throwIfAborted()
    if(accounts.has(destination.connectionId)) throw new MigrationError('La destination est déjà ouverte. Verrouillez-la avant de recommencer.')
    const prepared=save?await prepareProfile(route,password,{reference:destination.reference,journalAnchor:await destination.journalAnchor(),fingerprint:await destination.localFingerprint(),signal}):undefined
    signal.throwIfAborted()
    verifiedCopy={destination,source,prepared,task}
    destination=undefined
    $('migration-form').reset()
    $('migration-test').disabled=false
    $('migration-test').hidden=false
    report('Copie intégralement vérifiée sur '+plan.target+'. Testez son ouverture avant de changer de stockage. La source reste disponible.')
  }catch(reason){
    destination?.lock()
    if(ticket===generation) $('migration-form').reset()
    report(signal.aborted?'Opération annulée. Les objets déjà copiés sont conservés.':
      (reason instanceof MigrationError || reason instanceof S3Error || reason instanceof VaultError?reason.message:'Vérification non confirmée.')+' La source est conservée. Vérifiez les accès et comparez de nouveau les deux emplacements.')
  }finally{
    if(ticket===generation){
      migrationTask=undefined
      if(!verifiedCopy){$('migration-cancel').hidden=true;working(false)}
    }
  }
}
$('migration-form').onsubmit=event=>{event.preventDefault();void migrationAction(false)}
$('migration-copy').onclick=()=>void migrationAction(true)
$('migration-test').onclick=async()=>{
  const copy=verifiedCopy
  if(!migrationEnabled() || !copy || copy.source!==current || copy.testing || copy.tested) return
  const {destination}=copy, status=$('migration-status')
  copy.testing=true
  $('migration-test').disabled=true
  status.textContent='Lecture de la copie sur le nouvel emplacement…'
  try{
    const entries=destination.entries
    const files=entries.filter(entry=>!entry.folder)
    const sample=files.find(entry=>entry.size>0)
    if(sample){
      // Check the same authenticated read path as the viewer, without
      // downloading a whole file or retaining decrypted bytes.
      const blocks=destination.chunks(sample.id)
      try{
        const {value,done}=await blocks.next()
        if(done || !value?.length) throw new Error()
        value.fill(0)
      }finally{await blocks.return()}
    }else await destination.refresh()
    if(verifiedCopy!==copy || destination.locked) return
    copy.tested=true
    $('migration-test').hidden=true
    $('migration-switch').hidden=false
    status.textContent='Ouverture réussie sur '+destination.coordinates.url+' · '+files.length+' fichier(s), '+
      (entries.length-files.length)+' dossier(s). '+(sample?'Premier bloc vérifié. ':'')+
      'Source conservée. Gardez les autres appareils arrêtés pendant le changement. Réémettez les liens et autorisations nécessaires.'
  }catch{
    if(verifiedCopy===copy) status.textContent='Lecture de la copie impossible. La source reste active. Vérifiez les droits et la connexion, puis réessayez ou annulez.'
  }finally{
    copy.testing=false
    if(!verifiedCopy || verifiedCopy===copy) $('migration-test').disabled=false
  }
}
$('migration-switch').onclick=async()=>{
  if(!migrationEnabled() || !verifiedCopy?.tested || verifiedCopy.source!==current) return
  const {source,destination,prepared,task}=verifiedCopy
  migrationTask=task
  switchingCopy=true
  verifiedCopy=undefined
  const ticket=generation
  $('migration-test').hidden=$('migration-switch').hidden=true
  try{
    $('migration-status').textContent='Dernière vérification des deux emplacements…'
    await confirmMigration(source,destination)
    task.signal.throwIfAborted()
    $('migration-cancel').hidden=true
    migrationTask=undefined
    if(ticket!==generation || current!==source) throw new Error()
    const previous=localSessions.get(source)
    if(previous?.auto){
      await keyring('suspendPassword',passwordRef(previous))
      await setAuto(previous.id,true,true,previous.generation)
    }
    if(ticket!==generation) throw new Error()
    if(prepared) localSessions.set(destination,await saveProfile(prepared,{signal:source.signal}))
    if(ticket!==generation) throw new Error()
    accounts.delete(source.connectionId)
    lockSession(source)
    registerSession(destination,destination.label+' · '+new URL(destination.coordinates.url).hostname+' · '+destination.id.slice(0,8))
    activate(destination)
    void monitorJournal(destination).catch(()=>anchorWarning(destination))
    progress('Destination ouverte. Source conservée.'+(prepared?(temporaryWindows?' Téléchargez le profil de destination pour le conserver.':' Profil de destination enregistré.'):' Conservez votre préfixe et les accès de destination.'))
  }catch{
    destination.lock()
    if(ticket===generation){
      $('migration-cancel').hidden=true
      migrationTask=undefined
      $('migration-status').textContent=task.signal.aborted?'Changement annulé. Source conservée.':
        'Changement non confirmé. Les deux copies sont conservées. Comparez les emplacements et vérifiez les profils locaux avant de réessayer.'
    }
  }finally{switchingCopy=false;if(ticket===generation) working(false)}
}
