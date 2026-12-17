import {normalize} from './s3.js'

const $=id=>document.getElementById(id)
const key='guuu.login.draft.v1'
const endpoint=/^https:\/\/s3[.-][a-z0-9-]+\.idrivee2\.com$/i
const placeholder='Déduite de l’adresse'
const coordinates=['url','region','username']

// Validate only the public fields. Never serialize a form, a mode, or credentials.
function checked(url,region,username) {
  const clean=normalize({url,region:region||'xx',username:username||'-',accessKey:'-',secretKey:'-'})
  if(endpoint.test(clean.url)) throw new Error('Indiquez le nom du bucket IDrive.')
  return {url:clean.url,region:region?clean.region:'',username:username?clean.username:''}
}
function origin() {
  const raw=$('url').value.trim().replace(/\/$/,'')
  const url=raw.includes('://')?raw:'https://'+raw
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
  const raw=$('url').value.trim().replace(/\/$/,'')
  const separate=endpoint.test(raw.includes('://')?raw:'https://'+raw)
  $('bucket-label').hidden=$('bucket').disabled=!separate
  $('bucket').required=separate
  if(!separate) $('bucket').value=''
  $('bucket-origin').textContent=''
  $('region').placeholder=placeholder
  let draft
  try {
    draft=checked(origin(),$('region').value.trim(),$('username').value.trim())
    $('bucket-origin').textContent='Destination · '+draft.url
    if(!draft.region) {
      const {region}=normalize({...draft,username:'-',accessKey:'-',secretKey:'-'})
      $('region').placeholder='Déduite · '+region
    }
  } catch {
    if(draft) $('region').placeholder='À préciser pour ce fournisseur'
  }
  store(draft)
}
export function loginConfig() {
  update()
  return normalize({
    url:origin(),region:$('region').value,username:$('username').value,
    accessKey:$('accessKey').value,secretKey:$('secretKey').value
  })
}
export function maskPassword(show=false) {
  const recovery=$('mode').value==='recover'
  $('password').type=show?'text':'password'
  $('toggle-password').setAttribute('aria-pressed',String(show))
  $('toggle-password').textContent=(show?'Masquer':'Afficher')+(recovery?' la clé de récupération':' le mot de passe')
}
export function resetLogin(keepDraft=false) {
  $('login').reset()
  $('bucket-label').hidden=$('bucket').disabled=true
  $('bucket').required=false
  $('bucket-origin').textContent=''
  $('region').placeholder=placeholder
  $('mode').onchange()
  if(!keepDraft) store(null)
}
export function setupLogin() {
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
