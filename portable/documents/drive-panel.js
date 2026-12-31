import {openCopy} from './drive-copy.js'
import {decodeText} from './text.js'

let active
export function closePanel() {
  active?.()
}

export function editCopy(session,entry,isCurrent,onExport) {
  closePanel()
  if (!isCurrent()) return
  const dialog = document.createElement('dialog')
  dialog.id = 'copy-panel'
  dialog.setAttribute('aria-labelledby','copy-title')
  dialog.innerHTML = `
    <div class="actions">
      <h2 id="copy-title">Copie locale</h2>
      <button id="copy-close">Fermer</button>
    </div>
    <p>Votre original reste intact. Le brouillon chiffré reste dans ce navigateur. Effacer les données du site le supprime.</p>
    <form id="copy-login">
      <label>Mot de passe du profil local
        <input id="copy-password" type="password" autocomplete="off" required minlength="12" placeholder="12 caractères minimum" autofocus>
      </label>
      <button id="copy-open" class="primary">Ouvrir la copie</button>
    </form>
    <div id="copy-page" hidden>
      <textarea id="copy-editor" aria-label="Contenu de la copie" autocomplete="off" spellcheck="false" autocapitalize="off"></textarea>
      <div class="actions">
        <button id="copy-save" class="primary">Enregistrer une version</button>
        <button id="copy-export">Exporter une copie dans le Drive</button>
      </div>
      <div class="actions">
        <label for="copy-history">Historique local</label>
        <select id="copy-history"></select>
        <button id="copy-restore">Restaurer cette version</button>
      </div>
      <fieldset id="copy-transfer-box">
        <legend>Vers les notes synchronisées</legend>
        <p>Seule la version sélectionnée dans l’historique sera chiffrée, sans brouillon ni autre version.</p>
        <div class="actions">
          <label>Mot de passe distinct du profil
            <input id="copy-transfer-password" type="password" autocomplete="off" minlength="12" maxlength="4096" placeholder="12 caractères minimum">
          </label>
          <button id="copy-transfer">Télécharger la version sélectionnée</button>
        </div>
      </fieldset>
      <fieldset id="copy-archive">
        <legend>Sauvegarde chiffrée</legend>
        <p>Toutes les copies locales de ce coffre et toutes leurs versions seront incluses. Enregistrez chaque brouillon, même dans les autres documents, avant de sauvegarder.</p>
        <div class="actions">
          <label>Mot de passe distinct de celui du profil
            <input id="copy-archive-password" type="password" autocomplete="off" minlength="12" placeholder="12 caractères minimum">
          </label>
          <button id="copy-backup">Télécharger l’archive</button>
        </div>
      </fieldset>
    </div>
    <p id="copy-status" role="status"></p>`
  const get = name => dialog.querySelector('#copy-'+name)
  const editor = get('editor'), password = get('password'), login = get('login')
  const history = get('history'), page = get('page'), status = get('status')
  const transferPassword = get('transfer-password')
  const archivePassword = get('archive-password')
  const controller = new AbortController()
  const {signal} = controller
  let copy, codec, dirty = false, unsafe = false, busy = false
  let pending = Promise.resolve(), sequence = 0

  function dispose() {
    if (signal.aborted) return
    active = null
    controller.abort()
    editor.value = transferPassword.value = archivePassword.value = password.value = status.textContent = get('title').textContent = ''
    history.replaceChildren()
    dialog.close()
    dialog.replaceChildren()
    dialog.remove()
    codec = null
    copy?.close()
    copy = null
  }
  function valid() {
    if (signal.aborted) return false
    if (isCurrent()) return true
    dispose()
    return false
  }
  function report(message,error=false) {
    if (!valid()) return
    status.textContent = message
    status.dataset.error = String(error)
  }
  function action(run) {
    return async event => {
      event.preventDefault()
      if (busy || !valid()) return
      busy = true
      login.inert = page.inert = true
      try {
        await pending
        if (valid()) await run()
      } catch (error) {
        report(error.message || 'Opération interrompue.',true)
      } finally {
        busy = false
        if (valid()) {
          login.inert = page.inert = false
          if (!page.hidden) editor.focus()
        }
      }
    }
  }
  async function reload(message) {
    const [doc,revisions] = await Promise.all([copy.read(),copy.history()])
    if (!valid()) return
    codec = decodeText(doc.bytes)
    editor.value = codec.text
    get('title').textContent = doc.name
    history.replaceChildren(...revisions.map((rev,i) =>
      new Option('V'+(revisions.length-i-1)+' · '+rev.slice(0,8),rev)))
    dirty = doc.draft
    unsafe = false
    login.hidden = true
    page.hidden = false
    report(dirty ? 'Brouillon récupéré' : message)
  }
  login.onsubmit = action(async () => {
    const secret = password.value
    password.value = ''
    if (secret.length < 12) throw new Error('12 caractères minimum.')
    report('Ouverture de la copie…')
    const opened = await openCopy({session,entry,password:secret,signal,isCurrent})
    if (!valid()) return opened.close()
    copy = opened
    try {
      await reload('Copie locale ouverte')
    } catch (error) {
      copy?.close()
      copy = null
      throw error
    }
  })
  editor.oninput = () => {
    if (!valid()) return
    const ticket = ++sequence
    dirty = unsafe = true
    report('Modification en cours…')
    pending = pending.then(async () => {
      if (!valid() || ticket !== sequence) return
      await copy.saveDraft(codec.encode(editor.value))
      if (!valid() || ticket !== sequence) return
      unsafe = false
      report('Brouillon enregistré')
    }).catch(error => {
      if (ticket === sequence) report('Brouillon non enregistré. '+error.message,true)
    })
  }
  get('save').onclick = action(async () => {
    await copy.save(codec.encode(editor.value))
    if (valid()) await reload('Version enregistrée')
  })
  get('restore').onclick = action(async () => {
    if (dirty && !confirm('Remplacer le brouillon par cette version ?')) return
    await copy.restore(history.value)
    if (valid()) await reload('Version restaurée')
  })
  get('export').onclick = action(async () => {
    report('Export en cours…')
    const name = await copy.exportToDrive(codec.encode(editor.value))
    if (!valid()) return
    await onExport()
    report('Copie exportée dans le Drive · '+name)
  })
  function downloadEncrypted(bytes,filename,message) {
    try {
      if (!valid()) return
      const link = document.createElement('a')
      link.download = filename
      link.href = URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}))
      setTimeout(() => URL.revokeObjectURL(link.href),60000)
      link.click()
      report(message)
    } finally {
      bytes.fill(0)
    }
  }
  get('transfer').onclick = action(async () => {
    const secret = transferPassword.value
    transferPassword.value = ''
    if (dirty || unsafe) throw new Error('Enregistrez le brouillon avant le transfert.')
    if (!history.value || secret.length < 12) throw new Error('Sélectionnez une version et utilisez au moins 12 caractères.')
    report('Chiffrement de la version sélectionnée…')
    const bytes = await copy.transfer(history.value,secret)
    downloadEncrypted(bytes,'copie-drive.guuu','Téléchargement de la copie chiffrée demandé.')
  })
  get('backup').onclick = action(async () => {
    const secret = archivePassword.value
    archivePassword.value = ''
    if (dirty || unsafe) throw new Error('Enregistrez le brouillon avant de sauvegarder.')
    if (secret.length < 12) throw new Error('Le mot de passe de l’archive doit contenir au moins 12 caractères.')
    report('Préparation de l’archive chiffrée…')
    const bytes = await copy.backup(secret)
    downloadEncrypted(bytes,'copies-drive.guuu','Téléchargement de l’archive chiffrée demandé.')
  })
  function dismiss(event) {
    event.preventDefault()
    if (!unsafe || confirm('Fermer malgré les modifications non enregistrées ?')) dispose()
  }
  get('close').onclick = dismiss
  dialog.oncancel = dismiss
  dialog.onclose = dispose
  active = dispose
  document.body.append(dialog)
  dialog.showModal()
}

// app.js only calls this hook for a registered synthetic owner.
// The catalogue receives a version label and a liveness check, never a session.
export function mountTeam(owner,isCurrent){
  if(!document.querySelector('link[data-team-lab="v1"]'))return
  const openTeam=document.createElement('button')
  openTeam.type='button'
  openTeam.id='team-open'
  openTeam.textContent='Équipe'
  document.getElementById('lock').before(openTeam)
  const unmount=()=>{openTeam.remove();closeDialog?.()}
  let closeDialog
  openTeam.onclick=async()=>{
    const controller=new AbortController()
    const signal=controller.signal
    const active=()=>!signal.aborted && openTeam.isConnected && isCurrent()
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
      if(signal.aborted)return
      closeDialog=undefined
      controller.abort()
      dialog.close()
      dialog.remove()
    }
    closeDialog=close
    window.addEventListener('pagehide',close,{signal})
    dialog.addEventListener('close',close,{signal})
    dismiss.onclick=close
    document.body.append(dialog)
    dialog.showModal()
    try{
      const {installTeam}=await import('./drive-team.js')
      if(!active())return close()
      dialog.append(installTeam({owner,active,signal}))
    }catch{
      close()
      openTeam.textContent='Équipe indisponible. Le Drive reste ouvert.'
    }
  }
  return unmount
}
