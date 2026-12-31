// Loaded as /lab.js only by the local test launcher. No real credentials.
import {installDriveLab} from './app.js'
import {open} from './engine.js'
import {randomId,sha256} from './crypto.js'
import {S3} from './s3.js'

if (location.protocol==='http:' && location.hostname==='127.0.0.1' &&
    location.pathname==='/drive-lab.html' && !location.search &&
    document.querySelector('script[type="module"][src="./lab.js"][data-drive-lab="v1"]')) {
  const {register,activate} = await installDriveLab()
  const spaces = new Map()
  function bucket(store) {
    const data = spaces.get(store.origin)
    if (!data) throw Error('Destination de test inconnue')
    return data
  }
  // Keep the real account envelope, journal, file blocks and upload machinery.
  // Replace only the storage transport on this dedicated page.
  S3.prototype.list = async function(prefix='',visit,onPage) {
    const data = bucket(this)
    const names = [...data.keys()].filter(name=>name.startsWith(prefix)).sort()
    if (onPage) onPage(names.length,names,names.map(name=>data.get(name).length),
      await Promise.all(names.map(name=>sha256(data.get(name)))))
    if (visit) for (const name of names) await visit(name)
    return names
  }
  S3.prototype.get = async function(path,max) {
    const bytes = bucket(this).get(path)
    if (bytes && bytes.length>max) throw Error('Lecture hors limite')
    return bytes?.slice()
  }
  S3.prototype.put = async function(path,bytes) {
    const data = bucket(this)
    if (data.has(path)) throw Object.assign(Error('Objet existant'),{code:'exists'})
    data.set(path,bytes.slice())
  }
  const banner = document.createElement('aside')
  banner.id = 'drive-lab'
  const status = document.createElement('span')
  status.textContent = 'Préparation de deux Drives fictifs…'
  banner.append(status)
  document.body.prepend(banner)
  const owners = []
  for (const version of [1,2]) {
    const origin = 'https://lab'+version+'-'+randomId().slice(0,16)+'.s3.example.invalid'
    spaces.set(origin,new Map())
    const config = {url:origin,region:'eu-west-1',username:'Démo v'+version,
      accessKey:randomId(),secretKey:randomId()}
    const password = randomId()
    const session = await open(config,password,{version,create:true,onRecovery:()=>true})
    config.reference = session.reference
    const sample = new File(['\uFEFF# Démo v'+version+'\r\nNote fictive\n'],'Essai.md',{type:'text/markdown'})
    await session.upload('',[sample,new File(['Texte v'+version],'Note.txt',{type:'text/plain'}),
      new File(['test'],'Exclu.bin')])
    register(session,config.username)
    owners.push(session)
    const button = document.createElement('button')
    button.textContent = 'Rouvrir v'+version
    button.id = 'reopen-'+version
    button.disabled = true
    let active = session
    const watch = () => active.signal.addEventListener('abort',()=>{button.disabled=false},{once:true})
    watch()
    button.onclick = async () => {
      if (!active.locked) return
      button.disabled = true
      try {
        active = await open(config,password,{version,skipIndex:true})
        register(active,config.username)
        owners[version-1]=active
        watch()
        activate(active)
      } catch {
        button.disabled = false
        status.textContent = 'Réouverture refusée.'
      }
    }
    banner.append(button)
  }
  status.textContent = 'Essai local · comptes fictifs en mémoire. Sauvegardez les copies et leurs versions avant de recharger.'
  if(document.querySelector('link[data-team-lab="v1"]')){
    const openTeam=document.createElement('button')
    openTeam.type='button'
    openTeam.id='team-open'
    openTeam.textContent='Équipe'
    banner.append(openTeam)
    openTeam.onclick=async()=>{
      const current=()=>owners.find(o=>o.connectionId===document.getElementById('account').value)
      const session=current()
      const controller=new AbortController()
      const signal=controller.signal
      const active=()=>!signal.aborted && session && !session.locked && current()===session &&
        !document.getElementById('drive').hidden && session.access==='owner'
      if(!active() || document.getElementById('drive-team-panel'))return
      const dialog=document.createElement('dialog')
      dialog.id='drive-team-panel'
      dialog.setAttribute('aria-label','Espaces et documents de l’équipe')
      const dismiss=document.createElement('button')
      dismiss.type='button'
      dismiss.id='team-dismiss'
      dismiss.textContent='Retour au Drive'
      dialog.append(dismiss)
      const close=()=>{
        controller.abort()
        dialog.close()
        dialog.remove()
      }
      session.signal.addEventListener('abort',close,{once:true,signal})
      document.addEventListener('portable-active',close,{signal})
      window.addEventListener('pagehide',close,{signal})
      dialog.addEventListener('close',close,{signal})
      dismiss.onclick=close
      document.body.append(dialog)
      dialog.showModal()
      try{
        const {installTeam}=await import('./documents/drive-team.js')
        if(!active())return close()
        dialog.append(installTeam({owner:'v'+session.version,active,signal}))
      }catch{
        close()
        status.textContent='Équipe indisponible. Le Drive reste ouvert.'
      }
    }
  }
  activate(owners[0])
}
