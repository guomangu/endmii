import {offerAccess,discardOffer,receivedAccess} from './handoff.js'
import './migrate.js'
import {deviceProfiles} from './device.js'
import {setLoginHook} from './app.js'
import {makePolicy,prepareKit,useKit,KitError} from './account-kit.js'

const el=id=>document.getElementById(id)
const rememberAddress=deviceProfiles()
const downloads=new Set()
let operation
const address=id=>{
  const raw=el(id).value.trim()
  return raw && !raw.includes('://')?'https://'+raw:raw
}
for(const input of document.querySelectorAll('#quick input,#kit-form input')){
  input.setAttribute('autocorrect','off')
  input.autocapitalize='off'
  input.spellcheck=false
}
for(const id of ['quick-url','kit-url']){
  el(id).addEventListener('change',()=>{el(id).value=address(id)})
}
setLoginHook(({url,region,username})=>{
  if(!operation && el('mode').value!=='recover'){
    rememberAddress({url,region,username},'hint-direct')
  }
})
el('mode').addEventListener('change',()=>{
  if(el('mode').value==='recover') el('hint-direct').checked=false
})

function feedback(id,message='',failed=false){
  el(id).textContent=message
  el(id).dataset.error=String(failed)
}
function busy(value){
  for(const id of ['login','simple-access','join-controls','verify-controls','back']) el(id).inert=value
  el('access').setAttribute('aria-busy',String(value))
}
function wipeManager(){
  for(const id of ['kit-accessKey','kit-secretKey','kit-phrase','kit-confirm']) el(id).value=''
  el('kit-consent').checked=false
}
function resetAccess(keepQuick=false){
  el('quick').reset()
  el('kit-form').reset()
  el('kit-manager').open=false
  if(keepQuick!==true) el('kit-access').open=false
  el('hint-direct').checked=false
  feedback('quick-result')
  feedback('kit-result')
  for(const url of downloads) URL.revokeObjectURL(url)
  downloads.clear()
}
function cancel(event){
  operation?.abort()
  operation=undefined
  busy(false)
  resetAccess(event?.detail==='profile')
}
window.addEventListener('pagehide',cancel)
document.addEventListener('portable-active',resetAccess)
document.addEventListener('portable-clear',cancel)
for(const id of ['back','lock','lock-all']) el(id).addEventListener('click',cancel)
for(const [panel,form,result] of [
  ['kit-access','quick','quick-result'],['kit-manager','kit-form','kit-result']
]){
  el(panel).addEventListener('toggle',()=>{
    if(!el(panel).open){
      el(form).reset()
      feedback(result)
    }
  })
}
function download(blob,name){
  const link=document.createElement('a')
  link.download=name
  link.href=URL.createObjectURL(blob)
  downloads.add(link.href)
  document.body.append(link)
  try { link.click() }
  finally {
    link.remove()
    setTimeout(()=>{
      if(downloads.delete(link.href)) URL.revokeObjectURL(link.href)
    },60000)
  }
}
async function run(result,action){
  if(operation || el('simple-access').inert || el('access').hidden) return
  const controller=new AbortController()
  operation=controller
  busy(true)
  feedback(result,'Vérification en cours…')
  try {
    await action(controller.signal)
  } catch(reason){
    if(!controller.signal.aborted){
      feedback(result,reason instanceof KitError ? reason.message :
        'Opération impossible. Vérifiez le kit, les informations saisies et les droits S3.',true)
    }
  } finally {
    if(operation===controller){
      operation=undefined
      busy(false)
    }
  }
}

function activation(){
  const create=el('quick-create').checked
  el('quick-confirm-label').hidden=el('quick-confirm').disabled=!create
  el('quick-pass').autocomplete=create?'new-password':'current-password'
  el('quick-confirm').autocomplete='new-password'
  el('quick-confirm').value=''
  el('quick-submit').textContent=create?'Activer mon compte':'Ouvrir mon Drive'
}
el('quick-create').onchange=activation
el('quick').onreset=()=>queueMicrotask(activation)
activation()
el('quick').onsubmit=event=>{
  event.preventDefault()
  void run('quick-result',async signal=>{
    const expected=receivedAccess('quick')
    if(expected && !el('quick-verified').checked) return feedback('quick-result','Confirmez cette origine et ce compte.',true)
    const file=expected?.blob || el('quick-file').files[0]
    const phrase=el('quick-phrase').value
    const password=el('quick-pass').value
    const create=el('quick-create').checked
    const confirmed=!create || password===el('quick-confirm').value
    const wanted=el('hint-quick').checked
    const url=address('quick-url')
    const username=el('quick-user').value.trim()
    el('hint-quick').checked=false
    if(!file || !phrase || !username || !/^https:\/\/[a-zA-Z0-9.-]+\/?$/.test(url)){
      return feedback('quick-result','Choisissez un kit et indiquez sa phrase, l’origine HTTPS et l’identifiant confirmés.',true)
    }
    if([...password].length<12 || password===phrase || !confirmed){
      return feedback('quick-result','Vérifiez votre mot de passe privé et sa confirmation. Utilisez au moins 12 caractères et un secret différent de la phrase de transport.',true)
    }
    const coords=await useKit(file,phrase,url,username,password,create,signal,expected)
    if(signal.aborted) return
    el('quick').reset()
    rememberAddress({url:coords.url,region:coords.region,username:coords.username},'hint-quick',wanted)
    feedback('quick-result')
  })
}

function manager(policyOnly){
  discardOffer('kit-link')
  void run('kit-result',async signal=>{
    const config={url:address('kit-url'),region:el('kit-region').value.trim(),username:el('kit-user').value.trim()}
    const bucket=el('kit-bucket').value.trim()
    const accessKey=el('kit-accessKey').value.trim()
    const secretKey=el('kit-secretKey').value.trim()
    const phrase=el('kit-phrase').value
    const confirmed=phrase===el('kit-confirm').value
    const consent=el('kit-consent').checked
    el('kit-consent').checked=false
    const policy=await makePolicy(bucket,config)
    if(signal.aborted) return
    if(policyOnly){
      download(policy,'GUUU-titulaire-IAM.json')
      wipeManager()
      return feedback('kit-result','Téléchargement de la politique demandé. Appliquez-la chez le fournisseur avant de générer le kit.')
    }
    if(!accessKey || !secretKey || !consent){
      return feedback('kit-result','Fournissez les deux clés dédiées et confirmez la vérification des droits.',true)
    }
    if(!phrase || !confirmed){
      return feedback('kit-result','Saisissez et confirmez la phrase de transport.',true)
    }
    const kit=await prepareKit({...config,accessKey,secretKey},phrase,signal)
    if(signal.aborted) return
    offerAccess('kit-link',kit,config,'kit')
    download(kit,'GUUU.guuuaccount')
    el('kit-form').reset()
    feedback('kit-result','Téléchargement du kit demandé. Aucun compte activé. Transmettez la phrase par un canal séparé.')
  })
}
el('kit-policy').onclick=()=>manager(true)
el('kit-form').onsubmit=event=>{
  event.preventDefault()
  manager(false)
}
