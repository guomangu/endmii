import './migrate.js'
import {deviceProfiles} from './device.js'
// Optional encrypted credential directory. Neither lookup nor decryption keys
// depend on provider credentials. Never include a capability in a URL.
import './argon2.js'
import {login,setLoginHook} from './app.js'
import {normalize} from './s3.js'
const encoder = new TextEncoder()
const el = id => document.getElementById(id)
// Only normalize a bare virtual-host address. Never accept HTTP or credentials in a URL.
el('url').addEventListener('change',()=>{
  const value=el('url').value.trim()
  if(value && !value.includes('://')) el('url').value='https://'+value
})
const simple = el('simple-access')
simple.innerHTML = `
<form id="quick" class="card" autocomplete="off">
  <strong>Connexion simplifiée</strong>
  <label>URL du bucket<input id="quick-url" required placeholder="bucket.s3.eu-west-4.idrivee2.com" autocapitalize="off" spellcheck="false"></label>
  <label>Identifiant<input id="quick-user" required autocapitalize="off" spellcheck="false"></label>
  <label>Mot de passe GUUU<input id="quick-pass" type="password" minlength="12" required autocomplete="off"></label>
  <button class="primary">Ouvrir mon Drive</button>
  <details><summary>Gérer mes accès enregistrés</summary>
    <p>La suppression de la fiche ne touche pas aux fichiers S3. Conservez vos clés fournisseur.</p>
    <button value="forget">Supprimer la fiche chiffrée</button>
  </details>
  <small role="status" id="quick-result"></small>
</form>
<p>Première connexion ou utilisation sans guuu.fr ? Utilisez les clés S3 dans le formulaire d’accès direct.</p>`
el('remember-access').innerHTML = `
<label><input id="remember" type="checkbox"> Activer la connexion simplifiée</label>
<small>Envoyer à guuu.fr une copie de ces clés S3 chiffrée sur cet appareil avec votre mot de passe GUUU. Préférez des clés limitées à ce coffre. La clé de récupération ne remplace pas vos accès S3.</small>`

const hex = arr => Array.from(arr,b=>b.toString(16).padStart(2,'0')).join('')
async function derive(url,username,password) {
  const additionalData=encoder.encode(JSON.stringify(['guuu-directory-v1',url,username]))
  const salt=new Uint8Array(await crypto.subtle.digest('SHA-256',additionalData))
  const raw=await globalThis.hashwasm.argon2id({password,salt,iterations:3,memorySize:65536,
    parallelism:1,hashLength:64,outputType:'binary'})
  try {
    const key=await crypto.subtle.importKey('raw',raw.subarray(32),'AES-GCM',false,['encrypt','decrypt'])
    return {key,id:hex(raw.subarray(0,32)),additionalData}
  } finally { raw.fill(0) }
}

async function directory(action,id,box='') {
  const response=await fetch('https://guuu.fr/portable/profile',{
    method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
    headers:{'Content-Type':'text/plain'},body:JSON.stringify({action,id,box}),
    signal:AbortSignal.timeout(15000)})
  if(!response.ok) throw Error()
  return response.text()
}

const rememberAddress=deviceProfiles()
let working=false
const form=el('quick')
function resetAccess(){
  form.reset()
  el('hint-direct').checked=false
  el('remember').checked=false
  el('quick-result').textContent=''
}
window.addEventListener('pagehide',resetAccess)
document.addEventListener('portable-active', resetAccess)
el('back').addEventListener('click',resetAccess)
const feedback=el('quick-result')
function setBusy(state){
  working=state
  el('login').inert=state
  el('back').inert=state
  form.querySelectorAll('button,input').forEach(button=>button.disabled=state)
}
function updateRemember(){
  const recover=el('mode').value==='recover'
  el('remember-access').hidden=recover
  if(recover) el('remember').checked=false
}
el('mode').addEventListener('change',updateRemember)
updateRemember()
setLoginHook(async (config,password)=>{
  if(!working) rememberAddress(normalize(config),'hint-direct')
  if(working || !el('remember').checked || el('mode').value==='recover') return
  el('remember').checked=false
  try {
    const {url,username,region,accessKey,secretKey}=normalize(config)
    const {id,key,additionalData}=await derive(url,username,password)
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const data=encoder.encode(JSON.stringify({region,accessKey,secretKey}))
    const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,data)
    data.fill(0)
    await directory('save',id,btoa(String.fromCharCode(...iv,...new Uint8Array(cipher))))
    el('status').textContent='Connexion simplifiée activée.'
  } catch {
    el('error').textContent='Enregistrement de la fiche impossible. Gardez vos clés S3 pour la prochaine connexion.'
  }
})

form.addEventListener('submit',async event=>{
  event.preventDefault()
  if(working) return
  const forget=event.submitter?.value==='forget'
  if(forget && !confirm('Retirer les clés chiffrées de guuu.fr ? La connexion directe restera disponible.')) return
  const password=el('quick-pass').value
  el('quick-pass').value=''
  feedback.textContent='Vérification…'
  setBusy(true)
  try {
    const raw=el('quick-url').value.trim().toLowerCase()
    const {url,username}=normalize({url:raw.includes('://')?raw:'https://'+raw,username:el('quick-user').value,
      region:'eu-west-1',accessKey:'x',secretKey:'x'})
    const {id,key,additionalData}=await derive(url,username,password)
    const box=await directory('open',id)
    if(box.length>8200) throw Error()
    const bytes=Uint8Array.from(atob(box),c=>c.charCodeAt(0))
    const clear=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData},key,bytes.slice(12)))
    const config=normalize({...JSON.parse(new TextDecoder().decode(clear)),url,username})
    clear.fill(0)
    if(forget){
      await directory('forget',id)
      feedback.textContent='Fiche supprimée. Vos fichiers restent sur S3.'
    } else {
      const wanted=el('hint-quick').checked
      await login(config,password)
      el('hint-quick').checked=wanted
      rememberAddress(config,'hint-quick')
      form.reset()
      feedback.textContent=''
    }
  } catch {
    feedback.textContent='Connexion impossible. Vérifiez le compte, le mot de passe et la disponibilité de la fiche ou utilisez les clés S3.'
  } finally { setBusy(false) }
})
