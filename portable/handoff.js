import {accessCode,launchUrl,newLinkRoute,incomingOrigin,parseLink} from './link-origin.js'
import {normalize} from './s3.js'
import {createAccessLink,openAccessLink,revokeLink,LinkError} from './links.js'
import {receivePairing} from './pairing.js'
import {drawQR} from './qr.js'

const el=id=>document.getElementById(id)
const dialog=el('handoff-dialog')
const status=message=>{el('handoff-status').textContent=message}
const roles={reader:'Lecture',depositor:'Dépôt',contributor:'Lecture et dépôt',kit:'Kit personnel'}
const coordinates=({url,region,username})=>url+' · '+region+' · '+username
let active
export function qr(id,url){
  const canvas=el(id)
  canvas.hidden=true
  canvas.width=1
  if(url){
    try{drawQR(canvas,url);canvas.hidden=false}
    catch{canvas.width=1} // Le lien reste copiable sans dessin.
  }
}
function eraseURL(){
  qr('handoff-qr')
  el('handoff-result').hidden=true
  el('handoff-url').value=''
  el('handoff-feedback').textContent=el('handoff-expiry').textContent=''
  el('handoff-revoke').onclick=null
}
export function desktopAction(panel,fragment,webBase){
  const button=document.querySelector('#'+panel+' .desktop-open')
  button.hidden=true
  button.onclick=null
  if(!fragment || webBase===null) return
  const base=webBase||location.origin+'/s/'
  const url=base+fragment
  try{
    if(new URL(base).origin!==location.origin || parseLink(url).fragment!==fragment) return
  }catch{return}
  button.hidden=false
  button.textContent='Copier et ouvrir GUUU'
  button.onclick=async()=>{
    if(!confirm('Copier le lien privé de '+location.origin+' dans le presse-papiers et demander l’ouverture de GUUU ? La commande d’ouverture ne contient pas le lien. Collez-le uniquement dans « Ouvrir un lien GUUU » sur votre appareil.')) return
    const action=button.onclick
    try{
      await navigator.clipboard.writeText(url)
      if(button.onclick!==action) return
      button.textContent='Lien copié · Continuer ici ou coller dans GUUU'
      location.href='guuu://open'
    }catch{
      if(button.onclick===action) button.textContent='Ouverture impossible · Réessayer ou continuer ici'
    }
  }
}
function service(task,origin,webBase=task.webBase){
  task.webBase=webBase
  task.origin=origin
  el('handoff-service').textContent=origin?(webBase?'Site · '+webBase+' · ':'')+(task.direct?'Stockage S3 · ':'Relais · ')+origin:''
}
export function stopHandoff(){resetHandoff(true)}
function resetPairForm(){
  el('pair-form').inert=false
  el('pair-form').reset()
  el('pair-password').value=''
  el('remember-pair').checked=el('auto-pair').checked=false
  el('remember-pair').dispatchEvent(new Event('change'))
  el('pair-login').disabled=false
}
function resetHandoff(close){
  desktopAction('handoff-dialog')
  const task=active
  active=null
  clearTimeout(task?.timer)
  task?.controller.abort()
  task?.pair?.cancel().catch(()=>{})
  if(close) dialog.close()
  el('handoff-service').textContent=''
  eraseURL()
  for(const id of ['handoff-open','pair-approve','handoff-retry','handoff-settings']){
    el(id).onclick=null
    el(id).hidden=true
  }
  el('pair-code').textContent=el('pair-origin').textContent=''
  el('pair-form').hidden=true
  el('pair-form').onsubmit=null
  resetPairForm()
  status('')
}
el('handoff-close').onclick=stopHandoff
dialog.oncancel=e=>{e.preventDefault();stopHandoff()}
dialog.onclose=()=>{if(!dialog.open && active) stopHandoff()}
function begin(title,message){
  resetHandoff(false)
  active={controller:new AbortController()}
  el('handoff-title').textContent=title
  status(message)
  if(!dialog.open) dialog.showModal()
  dialog.scrollTop=0
  return active
}
function failed(task,error){
  if(active!==task) return
  const {origin,owner}=task
  let message=error instanceof LinkError?error.message:'Opération interrompue. Vérifiez le lien et la connexion.'
  if(task.direct){
    message+=' Aucun relais contacté. Vérifiez le lien, les autorisations S3 et les règles CORS du stockage.'
  }else if(owner && !task.pair && !(error instanceof LinkError && error.code==='relay')){
    message+=' Aucun lien d’association confirmé. Vérifiez la connexion, la passerelle GUUU et les origines autorisées.'
  }
  // Release the channel and private URL without closing the modal on failure.
  resetHandoff(false)
  status(message)
  dialog.scrollTop=0
  if(origin) service(task,origin)
  if(owner && !owner.locked){
    const settings=el('handoff-settings'), retry=el('handoff-retry')
    retry.hidden=settings.hidden=false
    retry.onclick=()=>{if(!owner.locked) void startPair(owner,!task.direct)}
    settings.onclick=()=>{
      stopHandoff()
      el('link-origin-drive').click()
    }
    retry.focus({preventScroll:true})
  }
}
function deadline(task,expires){
  task.timer=setTimeout(()=>failed(task,new LinkError('Lien expiré. Créez un nouveau lien.')),Math.max(0,expires-Date.now()))
}
el('handoff-code').onclick=el('handoff-web').onclick=el('handoff-copy').onclick=async event=>{
  const mode=event.currentTarget.id
  const task=active, url=task?.ticket
  if(!url || el('handoff-result').hidden) return
  let output
  try{
    output=mode==='handoff-code'?accessCode(url):mode==='handoff-web'?launchUrl(url):url
    await navigator.clipboard.writeText(output)
    if(active===task) el('handoff-feedback').textContent=mode==='handoff-code'?'Code copié. Gardez-le privé.':'Lien copié.'
  }catch{
    if(active!==task) return
    if(!output){el('handoff-feedback').textContent='Adresse Web indisponible. Copiez le code.';return}
    el('handoff-url').value=output
    el('handoff-url').select()
    el('handoff-feedback').textContent='Copiez la sélection manuellement.'
  }
}
function show(task,link){
  deadline(task,link.expires)
  el('handoff-result').hidden=false
  task.ticket=link.url
  el('handoff-url').value=link.url
  el('handoff-copy').hidden=!link.url.startsWith('https://')
  try{el('handoff-web').hidden=!newLinkRoute().launchBase}catch{el('handoff-web').hidden=true}
  el('handoff-expiry').textContent='Expiration le '+new Date(link.expires).toLocaleString('fr-FR')
  qr('handoff-qr',accessCode(link.url))
  if(el('handoff-qr').hidden) el('handoff-feedback').textContent='Affichage du QR indisponible. Copiez le lien privé sur votre autre appareil.'
  el('handoff-revoke').hidden=!link.token
  if(link.token) el('handoff-revoke').onclick=async()=>{
    try{
      await revokeLink(link.id,link.token,link.origin)
      if(active===task) begin('Lien révoqué','Le fichier déjà retiré reste utilisable.')
    }catch{
      if(active===task) el('handoff-feedback').textContent='Révocation non confirmée. Réessayez.'
    }
  }
}
export function discardOffer(id){
  el(id).hidden=true
  el(id).onclick=null
}
// The relay choice is scoped to this one creation. Incoming links and
// renewals always retain the origin bound to their encrypted capability.
export function confirmCreationOrigin(route){
  try{route??=newLinkRoute()}
  catch{
    el(el('access').hidden?'link-origin-drive':'link-origin-access').click()
    return null
  }
  if(!route.origin){
    alert('Cette remise nécessite un relais. Choisissez-le dans Partage et connexion ou transmettez le fichier chiffré sans retrait unique.')
    return null
  }
  if(!confirm('Autoriser le relais '+route.origin+' à héberger les données chiffrées de ce lien ? Site de destination · '+(route.webBase||'Code uniquement')+'. Confirmez uniquement si vous faites confiance aux deux services.')) return null
  return route
}
export function offerAccess(id,blob,config,role){
  const {url,region,username}=normalize({...config,accessKey:'-',secretKey:'-'})
  if(role!=='kit' || id!=='kit-link') return
  const kind='kit'
  el(id).hidden=false
  el(id).onclick=async()=>{
    const route=confirmCreationOrigin()
    if(!route) return
    const {origin,webBase}=route
    const task=begin('Lien à usage unique','Création du lien…')
    service(task,origin,webBase)
    try{
      const link=await createAccessLink(blob,{origin,webBase,kind,url,region,username,role,ttl:3600,signal:task.controller.signal})
      if(task!==active){await revokeLink(link.id,link.token,link.origin);return}
      status('Envoyez la phrase séparément. Le lien permet un seul retrait. Vous pouvez le révoquer avant de fermer cette fenêtre.')
      show(task,link)
    }catch(error){failed(task,error)}
  }
}
const received=new Map()
export const receivedAccess=id=>received.get(id)
function clearReceived(id){
  received.delete(id)
  el(id+'-received').hidden=true
  el(id+'-source').textContent=''
  el(id+'-save').onclick=null
  el(id+'-verified').checked=false
  el(id+'-file').parentElement.hidden=false
  el(id+'-url').readOnly=false
  if(id==='quick') el('quick-user').readOnly=false
}
for(const [id,panel] of [['quick','kit-access'],['join','join-controls']]){
  el(id==='quick'?'quick':'join-form').addEventListener('reset',()=>clearReceived(id))
  el(panel).addEventListener('toggle',()=>{
    if(!el(panel).open && id==='join') el('join-form').reset()
  })
}
el('kit-manager').addEventListener('toggle',()=>{
  if(!el('kit-manager').open) discardOffer('kit-link')
})
function reset(){
  stopHandoff()
  discardOffer('kit-link')
  clearReceived('quick')
  clearReceived('join')
}
window.addEventListener('pagehide',reset)
document.addEventListener('portable-clear',reset)
document.addEventListener('portable-active',reset)
function fill(data){
  const kit=data.kind==='kit', id=kit?'quick':'join'
  const panel=el(kit?'kit-access':'join-controls')
  el(kit?'quick':'join-form').reset()
  received.set(id,data)
  el(id+'-received').hidden=false
  el(id+'-file').parentElement.hidden=true
  el(id+'-source').textContent=roles[data.role]+' · '+coordinates(data)
  el(id+'-url').value=data.url
  el(id+'-url').readOnly=true
  if(kit){
    el('quick-user').value=data.username
    el('quick-user').readOnly=true
  }
  el(id+'-save').onclick=()=>{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(data.blob)
    a.download=kit?'GUUU.guuuaccount':'GUUU.guuuinvite'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  panel.open=true
  panel.scrollIntoView({block:'start'})
  el(id+'-verified').focus()
}
function compare(task,code,action){
  eraseURL()
  el('pair-code').textContent=code
  el('pair-approve').hidden=false
  el('pair-approve').onclick=async()=>{
    el('pair-approve').hidden=true
    el('pair-approve').onclick=null
    status('En attente de l’autre appareil…')
    try{await action()}catch(error){failed(task,error)}
  }
}
export async function startPair(session,relay=false){
  let route
  try{route=newLinkRoute()}
  catch{el('link-origin-drive').click();return}
  const {webBase}=route
  const origin=relay?route.origin:undefined
  if(relay && !origin){el('link-origin-drive').click();return}
  if(relay && !confirm('Pour cette association uniquement, utiliser le relais '+origin+' pour les échanges chiffrés et '+(webBase||'un code sans site')+' comme destination ? Le relais verra les adresses IP des appareils.')) return
  const task=begin('Associer mon autre appareil',relay?'Préparation du lien via le relais…':'Préparation de l’échange chiffré sur votre stockage S3…')
  task.direct=!relay
  task.owner=session
  service(task,origin??session.coordinates.url,webBase)
  el('pair-origin').textContent='Stockage S3 · '+coordinates(session.coordinates)
  try{
    const pair=await session.startPairing(task.controller.signal,origin,webBase)
    if(task!==active){await pair.cancel();return}
    task.pair=pair
    service(task,pair.origin)
    show(task,pair)
    const instruction=el('handoff-qr').hidden?'Copiez ce lien':'Scannez ce code ou copiez le lien'
    status(instruction+' sur votre autre appareil avant expiration. '+(task.direct?'Pour éviter d’ouvrir le site, collez le lien dans GUUU. ':'')+'Gardez ce lien privé et cette fenêtre ouverte.')
    const code=await pair.waitCode()
    if(active!==task) return
    status('Vérifiez que les codes sont identiques sur vos deux appareils. En acceptant, vous transmettez vos clés S3 à cet appareil, sans le mot de passe GUUU. Refusez en fermant si vous avez un doute.')
    compare(task,code,async()=>{
      await pair.deliver(true)
      if(active!==task) return
      task.pair=null
      begin('Coordonnées envoyées','Saisissez votre mot de passe GUUU sur votre autre appareil.')
    })
  }catch(error){failed(task,error)}
}
function password(task,config,login){
  clearTimeout(task.timer)
  task.pair=null
  el('pair-code').textContent=''
  resetPairForm()
  el('pair-form').hidden=false
  status('Coordonnées reçues. Confirmez le compte et l’origine ci-dessous avant de vous connecter au stockage S3.')
  el('pair-password').focus()
  el('pair-form').onsubmit=async event=>{
    event.preventDefault()
    if(active!==task || el('pair-login').disabled || !event.currentTarget.reportValidity()) return
    const pass=el('pair-password').value
    el('pair-password').value=''
    el('pair-form').inert=true
    el('pair-login').disabled=true
    status('Connexion au compte…')
    try{
      await login(config,pass,{signal:task.controller.signal,remember:'pair'})
      if(active===task) stopHandoff()
    }
    catch{
      if(active!==task) return
      resetPairForm()
      status('Connexion impossible. Vérifiez le mot de passe et la connexion, puis réessayez.')
      el('pair-password').focus()
    }
  }
}
export function receiveAccess(fragment,login,incoming){
  const pairing=fragment.startsWith('#pair=')
  const task=pairing?begin('Associer cet appareil','Continuez uniquement si vous avez demandé cette association depuis votre propre appareil. Vérifiez ensuite le compte, le stockage et le code sur les deux appareils.'):
    begin('Recevoir un accès','Ce lien est à usage unique. Continuer retire le fichier chiffré. Préparez la phrase reçue séparément.')
  task.direct=pairing && incoming?.direct===true
  if(task.direct){
    status('Vérifiez que cette adresse S3 correspond exactement à celle de votre autre appareil. Continuer autorise la lecture et l’écriture de données d’association chiffrées dans ce stockage et lui révèle votre adresse IP. Comparez ensuite les codes avant d’accepter sur les deux appareils.')
    service(task,incoming.origin,incoming.webBase)
  }else try{service(task,incomingOrigin(incoming),incoming?.webBase)}
  catch{failed(task,new LinkError('Domaine non confirmé. Ouvrez le lien complet sur son domaine d’origine.'));return}
  if(!incoming || incoming.fromPage) desktopAction('handoff-dialog',fragment,incoming?.webBase)
  el('handoff-open').textContent=task.direct?'Je reconnais ce stockage · Continuer via S3':'Continuer'
  el('handoff-open').hidden=false
  el('handoff-open').onclick=async()=>{
    desktopAction('handoff-dialog')
    el('handoff-open').hidden=true
    el('handoff-open').onclick=null
    const signal=task.controller.signal
    status('Ouverture du lien…')
    try{
      if(!pairing){
        const access=await openAccessLink(fragment,{signal,confirm:true,incoming})
        if(active!==task) return
        stopHandoff()
        fill(access)
        return
      }
      const pair=await receivePairing(fragment,signal,task.direct?{...incoming,confirmed:true}:incoming)
      if(active!==task){await pair.cancel();return}
      task.pair=pair
      deadline(task,pair.expires)
      el('pair-origin').textContent='Stockage S3 · '+coordinates(pair)
      status('Confirmez cette origine et ce compte. Acceptez les clés S3 uniquement si ce code correspond à celui affiché sur votre autre appareil.')
      compare(task,pair.code,async()=>{
        const config=await pair.accept(true)
        if(active===task) password(task,config,login)
      })
    }catch(error){
      if(!pairing && error.transient) failed(task,new LinkError('Retrait à vérifier. La réponse a été interrompue. Vérifiez le fichier reçu ou demandez une nouvelle remise à l’émetteur.'))
      else failed(task,error)
    }
  }
}
