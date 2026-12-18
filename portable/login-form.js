import {normalize,suggestBucketHost} from './s3.js'
import {parseReference} from './vault-identity.js'

const $=id=>document.getElementById(id)
const key='guuu.login.draft.v1'
const endpoint=/^https:\/\/s3[.-][a-z0-9-]+\.idrivee2\.com$/i
const awsService=/^https:\/\/s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com(?:\.cn)?$/i
const missingBucket='Indiquez le nom du bucket Amazon S3 dans le nom d’hôte ou ajoutez /nom-du-bucket pour vérifier une proposition.'
const placeholder='Déduite de l’adresse'
const coordinates=['url','region','username']

// Validate only the public fields. Never serialize a form, a mode, or credentials.
function checked(url,region,username) {
  const clean=normalize({url,region:region||'xx',username:username||'-',accessKey:'-',secretKey:'-'})
  if(awsService.test(clean.url)) throw new Error(missingBucket)
  if(endpoint.test(clean.url)) throw new Error('Indiquez le nom du bucket IDrive.')
  return {url:clean.url,region:region?clean.region:'',username:username?clean.username:''}
}
function origin() {
  const raw=$('url').value.trim().replace(/\/$/,'')
  const url=raw.includes('://')?raw:'https://'+raw
  if(awsService.test(url)) throw new Error(missingBucket)
  if(!endpoint.test(url)) return url
  const bucket=$('bucket').value.trim()
  if(!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes('..'))
    throw new Error('Vérifiez le nom du bucket IDrive.')
  return 'https://'+bucket+'.'+url.slice(8)
}
function store(draft) {
  try {
    if(draft) sessionStorage.setItem(key,JSON.stringify(draft))
    else sessionStorage.removeItem(key)
  } catch {
    $('draft-note').textContent='Stockage de cet onglet indisponible. Gardez cette page ouverte.'
  }
}
function update() {
  const suggestion=suggestBucketHost($('url').value)
  const accept=$('use-bucket-host')
  accept.hidden=!suggestion
  accept.onclick=null
  const raw=$('url').value.trim().replace(/\/$/,'')
  const separate=endpoint.test(raw.includes('://')?raw:'https://'+raw)
  $('bucket-label').hidden=$('bucket').disabled=!separate
  $('bucket').required=separate
  if(!separate) $('bucket').value=''
  $('bucket-origin').textContent=''
  $('region').placeholder=placeholder
  if(suggestion){
    store(null)
    const source=$('url').value
    $('bucket-origin').textContent=suggestion.provider+' · Vérifiez le nom d’hôte proposé : '+suggestion.url+
      ' · Région proposée : '+suggestion.region+'. L’application de cette proposition efface les clés et le choix du coffre. Vous pourrez corriger l’adresse et la région avant de vous connecter.'
    accept.onclick=()=>{
      if($('login').inert || accept.hidden) return
      if($('url').value!==source) return update()
      clearCredentials()
      clearDiscovery()
      $('remember-direct').checked=false
      if($('hint-direct')) $('hint-direct').checked=false
      $('url').dispatchEvent(new Event('bucket-host-accepted'))
      $('remember-direct').dispatchEvent(new Event('change'))
      $('url').value=suggestion.url
      $('region').value=suggestion.region
      $('url').dispatchEvent(new Event('input'))
      $('url').focus()
    }
    return
  }
  let draft
  try {
    draft=checked(origin(),$('region').value.trim(),$('username').value.trim())
    const host=new URL(draft.url).hostname
    const provider=host.endsWith('.idrivee2.com')?'IDrive e2':
      /\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com(?:\.cn)?$/.test(host)?'Amazon S3':'S3 compatible'
    $('bucket-origin').textContent=provider+' · Bucket dans le nom d’hôte · '+draft.url
    if(!draft.region) {
      const {region}=normalize({...draft,username:'-',accessKey:'-',secretKey:'-'})
      $('region').placeholder='Déduite · '+region
    }
  } catch(reason) {
    if(reason.message===missingBucket) $('bucket-origin').textContent=missingBucket
    if(draft) $('region').placeholder='À préciser pour ce fournisseur'
  }
  store(draft)
}
export function creationV2Available(){
  return globalThis.guuuCreateV2!==false && document.querySelector('meta[name="guuu-create-v2"]')?.content==='enabled'
}
export function clearRepair(){
  $('repair-option').hidden=true
  $('repair-descriptor').checked=false
}
export function referenceMode(){
  const panel=$('existing-vault')
  panel.hidden=$('mode').value==='create'
  if(panel.hidden) panel.open=false
  const active=panel.open
  const alias=active || (panel.hidden && creationV2Available())
  $('username').required=!alias
  $('username-label').textContent=active?'Alias facultatif':alias?'Identifiant facultatif':'Identifiant'
  $('vault-reference').required=active
  if(!active) clearDiscovery()
}
export function clearDiscovery(){
  clearRepair()
  $('vault-results').replaceChildren()
  $('vault-results').parentElement.hidden=true
  $('vault-reference').value=''
  $('vault-discovery').textContent=''
}
// Only the public coordinates of the last attempt can authorize a repair retry.
let previousTarget
export function loginConfig({discover=false}={}) {
  update()
  if(!$('use-bucket-host').hidden) throw new Error('Vérifiez et acceptez l’adresse proposée ou saisissez vous-même le nom d’hôte du bucket.')
  const explicit=$('existing-vault').open && $('mode').value!=='create'
  const config=normalize({
    url:origin(),region:$('region').value,
    username:$('username').value.trim() || (explicit || discover || ($('mode').value==='create' && creationV2Available())?'Coffre':''),
    accessKey:$('accessKey').value,secretKey:$('secretKey').value
  })
  if(awsService.test(config.url)) throw new Error(missingBucket)
  if(endpoint.test(config.url)) throw new Error('Indiquez le nom du bucket IDrive.')
  if(explicit && !discover){
    const reference=$('vault-reference').value
    try{parseReference(reference)}
    catch{throw new Error('Préfixe de coffre invalide. Copiez le chemin complet, barre finale comprise.')}
    config.reference=reference
  }
  const target=config.reference && JSON.stringify([config.url,config.region,config.reference])
  if(!target || target!==previousTarget) clearRepair()
  previousTarget=target
  return config
}
let maskTimer
export function maskPassword(show=false) {
  clearTimeout(maskTimer)
  if(show) maskTimer=setTimeout(()=>maskPassword(),15000)
  const recovery=$('mode').value==='recover'
  $('password').type=show?'text':'password'
  $('toggle-password').setAttribute('aria-pressed',String(show))
  $('toggle-password').textContent=(show?'Masquer':'Afficher')+(recovery?' la clé de récupération':' le mot de passe')
}
export function resetLogin(keepDraft=false) {
  $('login').reset()
  $('use-bucket-host').hidden=true
  $('use-bucket-host').onclick=null
  $('existing-vault').open=false
  $('bucket-label').hidden=$('bucket').disabled=true
  $('bucket').required=false
  $('bucket-origin').textContent=''
  $('region').placeholder=placeholder
  $('mode').onchange()
  if(!keepDraft) store(null)
}
export function clearCredentials(){
  maskPassword()
  for(const id of ['local-password','password','accessKey','secretKey','quick-phrase','quick-pass','quick-confirm']) $(id).value=''
  for(const field of document.querySelectorAll('#join-form input[type=password],#kit-form input[type=password]')) field.value=''
}
function accessPaths(){
  for(const mode of ['login','create','recover']) $('start-'+mode).onclick=()=>{
    if($('login').inert) return
    $('mode').value=mode
    $('mode').onchange()
    $('url').focus()
  }
  $('start-link').onclick=()=>{if(!$('simple-access').inert){clearCredentials();$('open-link-access').click()}}
  $('start-received').onclick=()=>{
    if($('simple-access').inert) return
    clearCredentials()
    $('join-controls').open=$('kit-access').open=true
    $('kit-access').querySelector('summary').focus()
  }
  $('start-backup').onclick=()=>{
    if($('login').inert) return
    clearCredentials()
    $('verify-controls').open=true
    $('verify-file').focus()
  }
  let timer
  const toggle=$('toggle-local-password'), field=$('local-password')
  function reveal(show=false){
    clearTimeout(timer)
    field.type=show?'text':'password'
    toggle.setAttribute('aria-pressed',String(show))
    toggle.textContent=show?'Masquer le mot de passe':'Afficher le mot de passe'
    if(show) timer=setTimeout(()=>reveal(),15000)
  }
  toggle.onclick=()=>reveal(field.type==='password')
  $('local-select').addEventListener('change',()=>reveal())
  $('local-login').addEventListener('submit',()=>reveal())
  $('local-login').addEventListener('click',event=>{
    if(event.target!==toggle && event.target.closest('button')) reveal()
  })
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){reveal();maskPassword()}
  })
}
export function setupLogin() {
  accessPaths()
  $('creation-help').hidden=!creationV2Available()
  $('existing-vault').addEventListener('toggle',referenceMode)
  $('vault-reference').oninput=()=>{
    clearRepair()
    if($('vault-reference').value) $('existing-vault').open=true
    referenceMode()
    $('vault-results').value=$('vault-reference').value
  }
  $('vault-results').onchange=()=>{
    clearRepair()
    $('vault-reference').value=$('vault-results').value
  }
  for(const field of ['url','region','bucket']){
    $(field).addEventListener('input',()=>{
      clearRepair()
      if($('vault-results').options.length) clearDiscovery()
    })
  }
  // Credentials are cleared after failure. Retain the selected prefix on re-entry,
  // but discard the old credential's listing. The engine authenticates again.
  for(const field of ['accessKey','secretKey']){
    $(field).addEventListener('input',()=>{
      $('vault-results').replaceChildren()
      $('vault-results').parentElement.hidden=true
      $('vault-discovery').textContent=''
    })
  }
  for(const field of document.querySelectorAll('input:not([type=checkbox],[type=file])')) {
    if(!field.closest('#access') && !field.id.startsWith('vault-')) continue
    field.autocapitalize='off'
    field.setAttribute('autocorrect','off')
    field.spellcheck=false
  }
  for(const id of [...coordinates,'bucket']) $(id).addEventListener('input',update)
  $('toggle-password').onclick=()=>maskPassword($('password').type==='password')
  try {
    const raw=sessionStorage.getItem(key)
    if(!raw) return
    const draft=JSON.parse(raw)
    if(!draft || Object.keys(draft).sort().join(',')!=='region,url,username' ||
      !coordinates.every(id=>typeof draft[id]==='string')) throw new Error()
    const clean=checked(draft.url,draft.region,draft.username)
    for(const id of coordinates) $(id).value=clean[id]
    update()
  } catch { store(null) }
}
