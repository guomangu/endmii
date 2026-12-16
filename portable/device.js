// Only non-secret, user-approved connection hints may cross this boundary.
// Loopback ports change on every launch and can be reused by unrelated software.
import {normalize} from './s3.js'
const key='guuu:device:v1'
const durable=location.protocol==='https:'
const $=id=>document.getElementById(id)
function clean(data){
  if(!data || typeof data!=='object' || Array.isArray(data)) throw Error()
  const {url,region,username}=normalize({url:data.url,region:data.region,username:data.username,
    accessKey:'x',secretKey:'x'})
  return {url,region,username}
}
function decode(text){
  const entries=JSON.parse(text)
  if(!Array.isArray(entries)||entries.length>32) throw Error()
  return entries.map(item=>{
    if(Object.keys(item).sort().join(',')!=='region,url,username') throw Error()
    return clean(item)
  })
}
function equal(a,b){return a.url===b.url && a.username===b.username}
function hints(){
  if(!durable) return []
  try{return decode(localStorage.getItem(key)||'[]')}catch{return []}
}

export function deviceProfiles(){
  const panel=document.createElement('details')
  panel.id='device-profiles'
  panel.innerHTML=`
    <summary>Mes adresses S3</summary>
    <p>Les adresses et identifiants sont visibles en clair. Les clés et mots de passe sont exclus.</p>
    <label>Profil<select id="hint-list"></select></label>
    <div class="actions">
      <button id="hint-fill" type="button">Préremplir</button>
      <button id="hint-delete" type="button">Oublier</button>
    </div>
    <div class="actions">
      <button id="hint-export" type="button">Exporter les adresses</button>
      <button id="hint-import" type="button">Charger un fichier</button>
      <input id="hint-file" type="file" accept=".json" hidden>
    </div>
    <small id="hint-status" role="status"></small>`
  $('simple-access').prepend(panel)
  let entries=hints()
  const list=$('hint-list')
  const feedback=$('hint-status')
  function render(){
    list.replaceChildren()
    entries.forEach((v,i)=>list.add(new Option(v.username+' · '+new URL(v.url).hostname,String(i))))
    if(!entries.length)list.add(new Option('Aucune adresse enregistrée',''))
    for(const id of ['hint-fill','hint-delete','hint-export','hint-list']) $(id).disabled=!entries.length
  }
  function commit(next){
    if(next.length>32) throw Error()
    if(durable){
      if(next.length) localStorage.setItem(key,JSON.stringify(next))
      else localStorage.removeItem(key)
    }
    entries=next
    render()
  }
  function addSwitch(parent,id){
    const label=document.createElement('label')
    label.innerHTML='<input type="checkbox" id="'+id+'">'+(durable?
      'Retenir l’adresse et l’identifiant sur cet appareil':'Ajouter aux adresses de cette session')
    parent.append(label)
  }
  addSwitch($('remember-access'),'hint-direct')
  addSwitch($('quick'),'hint-quick')
  if(!durable) feedback.textContent='Ce port local est temporaire. Exportez vos adresses pour les retrouver au prochain démarrage.'
  $('hint-fill').onclick=()=>{
    const entry=entries[list.selectedIndex]
    if(!entry) return
    $('login').reset()
    $('mode').dispatchEvent(new Event('change'))
    $('quick').reset()
    for(const name of ['accessKey','secretKey','password','quick-pass']) $(name).value=''
    $('quick-url').value=$('url').value=entry.url
    $('quick-user').value=$('username').value=entry.username
    $('region').value=entry.region
    $('quick-result').textContent=''
    feedback.textContent='Vérifiez le domaine avant de saisir vos accès.'
  }
  $('hint-delete').onclick=()=>{
    try{
      commit(entries.filter((_,i)=>i!==list.selectedIndex))
      feedback.textContent='Adresse retirée. Le coffre et sa fiche chiffrée restent disponibles.'
    }catch{feedback.textContent='Stockage local indisponible.'}
  }
  $('hint-export').onclick=()=>{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify(entries)],{type:'application/octet-stream'}))
    a.download='guuu-adresses.json'
    panel.append(a)
    a.click()
    a.remove()
    setTimeout(()=>URL.revokeObjectURL(a.href),3000)
  }
  $('hint-import').onclick=()=>$('hint-file').click()
  $('hint-file').onchange=async()=>{
    const file=$('hint-file').files[0]
    $('hint-file').value=''
    if(!file) return
    try{
      if(file.size>65536)throw Error()
      const incoming=decode(await file.text())
      const next=[...entries]
      for(const entry of incoming) if(!next.some(e=>equal(e,entry))) next.push(entry)
      if(!confirm('Ajouter '+(next.length-entries.length)+' adresses en clair ? Vérifiez chaque domaine avant utilisation.'))return
      commit(next)
      feedback.textContent='Adresses ajoutées sans connexion automatique.'
    }catch{feedback.textContent='Fichier invalide, stockage inaccessible ou limite de 32 adresses atteinte.'}
  }
  render()
  return function remember(config,id){
    if(!$(id).checked) return
    $(id).checked=false
    try{
      const normalized=clean(config)
      commit([normalized,...entries.filter(e=>!equal(e,normalized))])
    }catch{$('error').textContent='Compte ouvert, mais l’adresse n’a pas pu être enregistrée.'}
  }
}
