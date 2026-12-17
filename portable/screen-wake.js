// One owner per local video. A late request may resolve after the player closes.
export function keepVideoAwake(node, notify = () => {}) {
  if (node.tagName !== 'VIDEO') return () => {}
  let playing = false, hidden = false, active = false, lock, pending = false
  const events = new AbortController()
  const listen = (target, event, handler) =>
    target.addEventListener(event, handler, {signal: events.signal})

  async function acquire() {
    if (pending || lock || !navigator.wakeLock?.request) return
    pending = true
    try {
      const current = await navigator.wakeLock.request('screen')
      if (!active) return void current.release().catch(() => {})
      if (current.released) return
      lock = current
      current.addEventListener('release', () => {
        if (lock === current) lock = undefined
      }, {once: true})
    } catch { /* Power saving and browser permissions can deny a lock. */ }
    finally { pending = false }
  }
  function sync() {
    const wanted = playing && !node.paused && !node.ended && !node.error &&
      !hidden && !document.hidden && node.remote?.state !== 'connected'
    if (wanted !== active) {
      active = wanted
      notify(active)
    }
    if (active) void acquire()
    else if (lock) {
      void lock.release().catch(() => {})
      lock = undefined
    }
  }
  function stop() {
    playing = false
    sync()
  }
  listen(node, 'playing', () => { playing = true; sync() })
  for (const event of ['pause', 'ended', 'error', 'emptied']) listen(node, event, stop)
  listen(document, 'visibilitychange', sync)
  listen(window, 'pagehide', () => { hidden = true; sync() })
  listen(window, 'pageshow', () => { hidden = false; sync() })
  if (node.remote) {
    listen(node.remote, 'connect', sync)
    listen(node.remote, 'disconnect', sync)
  }
  return () => {
    events.abort()
    stop()
  }
}
