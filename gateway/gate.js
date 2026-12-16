(() => {
  'use strict'
  const valid = location.origin === 'https://guuu.fr' && location.pathname === '/' &&
    !location.search && /^#[a-f0-9]{64}$/.test(location.hash)
  let token = valid ? location.hash.slice(1) : ''
  if (location.hash) history.replaceState(null, '', location.pathname + location.search)
  if (!token) return

  const abort = new AbortController()
  const clear = () => { token = ''; abort.abort() }
  window.addEventListener('pagehide', clear, {once:true})
  async function request(path, method) {
    const response = await fetch(path, {
      method, mode:'same-origin', credentials:'omit', cache:'no-store', redirect:'error',
      referrerPolicy:'no-referrer', signal:abort.signal,
      headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
      body:method === 'POST' ? '{}' : undefined
    })
    if (!response.ok) throw new Error()
    return response
  }
  document.addEventListener('DOMContentLoaded', async () => {
    const status = document.getElementById('status')
    const gate = document.querySelector('.gate')
    const timeout = setTimeout(clear, 30000)
    status.textContent = 'Vérification de la session…'
    try {
      const ping = await request('/api/ping', 'POST')
      if (await ping.json() !== null) throw new Error()
      const html = await (await request('/client', 'GET')).text()
      const client = new DOMParser().parseFromString(html, 'text/html')
      const script = client.querySelector('script[type="module"]')?.getAttribute('src')
      const style = client.querySelector('link[rel="stylesheet"]')?.getAttribute('href')
      if (!/^\/assets\/index-[a-zA-Z0-9_-]+\.js$/.test(script) ||
          !/^\/assets\/index-[a-zA-Z0-9_-]+\.css$/.test(style)) throw new Error()
      const css = document.createElement('link')
      css.rel = 'stylesheet'
      css.href = style
      await new Promise((resolve,reject) => {
        css.onload = resolve
        css.onerror = reject
        document.head.append(css)
      })
      if (!token) throw new Error()
      const app = document.createElement('div')
      app.id = 'app'
      document.body.replaceChildren(app)
      window.addEventListener('guuu-client-ready', event => {
        event.detail.take = () => {
          const value = token
          token = ''
          return value
        }
      }, {once:true,signal:abort.signal})
      await import(script)
      if (token || !app.hasChildNodes()) throw new Error()
      document.querySelector('link[href="/gate.css"]').remove()
      document.title = client.title
    } catch {
      status.textContent = 'Accès impossible. Vérifiez le bureau et demandez un nouveau lien privé.'
      document.body.replaceChildren(gate)
    } finally {
      clearTimeout(timeout)
      clear()
    }
  }, {once:true})
})()
