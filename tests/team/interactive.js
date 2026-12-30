'use strict'

const el = id => document.getElementById(id)
const csrf = document.querySelector('meta[name="csrf"]').content
let state, tail = Promise.resolve(), failure = ''
const cards = [0,1,2].map(index => {
  const section = el('card').content.firstElementChild.cloneNode(true)
  const find = selector => section.querySelector(selector)
  const card = {section,index,displayed:'',queued:0,conflict:'',busy:false,composing:false}
  for (const key of ['editor','status','toggle','export','revoke','resolve']) {
    card[key] = find(key === 'editor' ? 'textarea' : key === 'status' ? '.state' : '.'+key)
    card[key].id = key+'-'+index
  }
  find('label').htmlFor = card.editor.id
  find('label').textContent = 'Éditeur '+(index+1)
  card.badge = find('.badge')
  card.editor.setAttribute('aria-describedby',card.status.id)
  card.editor.oncompositionstart = () => { card.composing = true }
  card.editor.oncompositionend = () => { card.composing = false; edit(card) }
  card.editor.oninput = () => edit(card)
  card.toggle.onclick = () => command('toggle',card)
  card.revoke.onclick = () => {
    if (confirm('Révoquer cet éditeur pour le reste de la session ?')) command('revoke',card)
  }
  card.resolve.onclick = () => {
    if (confirm('Abandonner la saisie locale et recharger la version du serveur ?')) command('state',card)
  }
  card.export.onclick = () => {
    const link = document.createElement('a')
    link.download = 'note-'+(index+1)+'.txt'
    link.href = URL.createObjectURL(new Blob([card.editor.value],{type:'text/plain;charset=utf-8'}))
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href),60000)
  }
  el('clients').append(section)
  return card
})

// Conserver le curseur sur les portions inchangées pendant une mise à jour distante.
function display(card,text) {
  const field = card.editor
  const old = field.value
  card.displayed = text
  if (old === text) return
  let left = 0, right = 0
  const limit = Math.min(old.length,text.length)
  while (left < limit && old[left] === text[left]) left++
  while (left+right < limit && old.at(-right-1) === text.at(-right-1)) right++
  const shift = pos => pos <= left ? pos :
    pos >= old.length-right ? pos+text.length-old.length : text.length-right
  const {selectionStart,selectionEnd,selectionDirection,scrollTop} = field
  field.value = text
  field.setSelectionRange(shift(selectionStart),shift(selectionEnd),selectionDirection)
  field.scrollTop = scrollTop
}

function render() {
  const status = el('status')
  status.classList.toggle('error',!!failure)
  if (!state) {
    status.textContent = failure || 'Ouverture de la session…'
    return
  }
  el('epoch').textContent = 'Époque de clé '+state.epoch
  const active = state.clients.filter(c => !c.revoked)
  const waiting = active.some(c => !c.online || c.pending)
  status.textContent = failure || (cards.some(c => c.conflict) ? 'Saisie locale à vérifier' :
    cards.some(c => c.queued) ? 'Envoi en cours…' : waiting ? 'Synchronisation partielle' :
    new Set(active.map(c => c.text)).size === 1 ? 'Éditeurs actifs synchronisés' : 'Versions distinctes')
  for (const card of cards) {
    const client = state.clients[card.index]
    card.section.dataset.mode = client.revoked ? 'revoked' : client.online ? 'online' : 'offline'
    card.badge.textContent = client.revoked ? 'Révoqué' : client.online ? 'En ligne' : 'Hors ligne'
    if (!card.conflict && !card.queued && !card.composing) display(card,client.text)
    card.editor.disabled = false
    card.editor.readOnly = client.revoked || card.busy
    card.toggle.textContent = client.online ? 'Passer hors ligne' : 'Reconnecter'
    card.toggle.disabled = card.revoke.disabled = card.busy || client.revoked || !!card.conflict
    card.export.disabled = false
    card.resolve.hidden = !card.conflict || client.revoked
    card.resolve.disabled = card.busy || !!card.queued
    card.status.classList.toggle('error',!!card.conflict)
    card.status.textContent = card.conflict ||
      (card.queued ? 'Modification en cours…' : client.pending+' en attente · Séquence '+client.after)
  }
}

async function request(body) {
  const response = await fetch('/api',{
    method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},
    body:JSON.stringify(body),redirect:'error'
  })
  if (!response.ok) throw new Error(response.status === 409 ? 'Conflit de versions.' : 'Action non confirmée.')
  const data = await response.json()
  if (data.clients?.length !== cards.length || data.clients.some(c => typeof c.text !== 'string'))
    throw new Error('Réponse inattendue.')
  state = data
}

function command(action,card,patch) {
  const editing = action === 'edit'
  if (editing) card.queued++
  else if (card) card.busy = true
  render()
  tail = tail.then(async () => {
    try {
      if (editing && card.conflict) return
      await request(action === 'state' ? {action} : {action,index:card.index,...patch})
      if (card && action === 'state') card.conflict = ''
      failure = ''
    } catch (error) {
      if (editing) card.conflict = error.message+' Texte local conservé. Exportez-le avant de recharger.'
      else failure = 'Action non confirmée. Actualisez la session.'
    } finally {
      if (editing) card.queued--
      else if (card) card.busy = false
      render()
    }
  })
}

function edit(card) {
  const text = card.editor.value
  if (card.composing || card.conflict || text === card.displayed) return
  const before = card.displayed
  card.displayed = text
  command('edit',card,{before,text})
}

el('refresh').onclick = () => command('state')
window.addEventListener('beforeunload',event => {
  if (cards.some(c => c.queued || c.conflict || c.composing) || state?.clients.some(c => c.pending)) {
    event.preventDefault()
    event.returnValue = true
  }
})
command('state')
