import assert from 'node:assert/strict'
import {keepVideoAwake} from '../screen-wake.js'

globalThis.window = new EventTarget()
window.top = window
globalThis.document = Object.assign(new EventTarget(), {hidden:false})
globalThis.location = new URL('https://appassets.androidplatform.net/portable/')
const {notifyMedia, notifyVideo} = await import('../background.js')
const messages = []
const port = {postMessage: data => messages.push(JSON.parse(data))}
window.dispatchEvent(Object.assign(new Event('message'), {
  data:'guuu-background', ports:[port], origin:location.origin
}))
port.onmessage({data:'ready'})

let requests = 0, releases = 0
function sentinel() {
  const lock = new EventTarget()
  lock.release = async () => {
    releases++
    lock.dispatchEvent(new Event('release'))
  }
  return lock
}
navigator.wakeLock = {request: async type => {
  assert.equal(type, 'screen')
  requests++
  return sentinel()
}}
const video = Object.assign(new EventTarget(), {tagName:'VIDEO', remote:new EventTarget()})
async function fire(event, target = video) {
  target.dispatchEvent(new Event(event))
  await Promise.resolve()
}
function check(active) {
  assert.equal(requests - releases, Number(active))
  assert.deepEqual(messages.at(-1), active
    ? {media:'playing', transfer:false, video:true}
    : {media:'playing', transfer:false})
}

notifyMedia('playing')
try {
  const audio = Object.assign(new EventTarget(), {tagName:'AUDIO'})
  const stopAudio = keepVideoAwake(audio, notifyVideo)
  await fire('playing', audio)
  stopAudio()
  check(false)
  const cleanup = keepVideoAwake(video, notifyVideo)
  await fire('playing')
  await fire('playing')
  check(true)
  assert.equal(requests, 1)
  for (const hidden of [true,false]) {
    document.hidden = hidden
    await fire('visibilitychange', document)
    check(!hidden)
  }
  video.remote.state = 'connected'
  await fire('connect', video.remote)
  check(false)
  video.remote.state = 'disconnected'
  await fire('disconnect', video.remote)
  check(true)
  await fire('pagehide', window)
  check(false)
  await fire('pageshow', window)
  check(true)
  for (const event of ['pause','ended','error','emptied']) {
    await fire(event)
    check(false)
    await fire('playing')
    check(true)
  }
  cleanup()
  await fire('playing')
  check(false)

  const pending = Promise.withResolvers()
  navigator.wakeLock.request = () => { requests++; return pending.promise }
  const close = keepVideoAwake(video, notifyVideo)
  await fire('playing')
  close()
  pending.resolve(sentinel())
  await pending.promise
  check(false)

  navigator.wakeLock.request = async () => { throw new Error('denied') }
  const dispose = keepVideoAwake(video, notifyVideo)
  await fire('playing')
  assert.equal(messages.at(-1).video, true)
  dispose()
  check(false)
} finally {
  notifyMedia('off')
}
console.log('Anti-veille vidéo et port Android simulé OK')
