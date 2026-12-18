// Keep the local asset server alive for lazy modules and media workers.
// Only a same-origin HEAD is accepted. No form, URL fragment or account state.
if (window === window.top && location.pathname === '/portable/') {
  const renew = async () => {
    try {
      const response = await fetch('/lease.js', {
        method: 'HEAD', mode: 'same-origin', credentials: 'omit',
        cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(5000)
      })
      if (response.ok) {
        if (response.headers.get('X-GUUU-Action')==='paste'){
          window.focus()
          window.guuuOpenPaste?.()
        }
        return
      }
    } catch {}
    if (!document.getElementById('launcher-expired')) {
      const message = document.createElement('p')
      message.id = 'launcher-expired'
      message.role = 'alert'
      message.textContent = 'Serveur local indisponible. Terminez les transferts en cours puis relancez GUUU pour retrouver tous les modules.'
      document.body.prepend(message)
    }
  }
  window.addEventListener('pageshow', renew)
  window.setInterval(renew, 2500)
}
