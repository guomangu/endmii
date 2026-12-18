import assert from 'node:assert/strict'
globalThis.window=new EventTarget()
window.top=window
globalThis.document=new EventTarget()
globalThis.location=new URL('https://appassets.androidplatform.net/portable/')
const {notifyMedia,notifyTransfer}=await import('../portable/background.js')
let state,stops=0,cancels=0
const port={postMessage:s=>state=JSON.parse(s)}
window.dispatchEvent(Object.assign(new Event('message'),{
  data:'guuu-background-v2',ports:[port],origin:location.origin
}))
port.onmessage({data:'ready'})
const task={cancel(){cancels++}}
notifyTransfer(task,'running')
try {
  notifyMedia('playing',{stop(){stops++}})
  const old=state.generation
  notifyMedia('playing',{stop(){stops++}})
  port.onmessage({data:'media-stop:'+old})
  assert.equal(stops,0)
  port.onmessage({data:'media-stop:'+state.generation})
  assert.equal(stops,1)
  assert.equal(cancels,0)
  assert.equal(state.transfer,true)
} finally {
  notifyMedia('off')
  notifyTransfer(task,'done')
}
