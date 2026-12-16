'use strict'

const field = document.querySelector('#link')
const consent = document.querySelector('#consent')
const error = document.querySelector('#error')
const button = document.querySelector('#connect')
const deadline = performance.timeOrigin + 300000
let expired = false

function expire() {
  expired = true
  field.value = ''
  consent.checked = false
  field.disabled = consent.disabled = button.disabled = true
  error.textContent = 'Écran de connexion expiré. Relancez GUUU sur Windows pour continuer.'
}

function checkTime() {
  if (Date.now() >= deadline || performance.now() >= 300000) expire()
}

setTimeout(expire, Math.max(0, 300000 - performance.now()))
window.addEventListener('pagehide', expire)
window.addEventListener('pageshow', checkTime)
document.addEventListener('visibilitychange', checkTime)

// Les champs de mot de passe suppriment les fins de ligne à la saisie.
field.addEventListener('paste', event => {
  if (/[\r\n]/.test(event.clipboardData?.getData('text/plain') || '')) {
    event.preventDefault()
    field.value = ''
    error.textContent = 'Collez uniquement le lien, sans retour à la ligne.'
  }
})
field.addEventListener('drop', event => event.preventDefault())
field.addEventListener('input', () => { error.textContent = '' })

field.form.addEventListener('submit', event => {
  event.preventDefault()
  const match = /^https:\/\/guuu\.fr\/#([0-9a-f]{64})$/.exec(field.value)
  field.value = ''
  checkTime()
  if (expired) return
  if (!match) {
    error.textContent = 'Lien invalide. Copiez le lien complet depuis GUUU, sans espace.'
    field.focus()
    return
  }
  if (!consent.checked) {
    error.textContent = 'Confirmez votre accord puis collez à nouveau le lien privé.'
    consent.focus()
    return
  }
  consent.checked = false
  location.replace('https://guuu.fr/#' + match[1])
})
