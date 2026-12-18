import assert from 'node:assert/strict'
import {setMaxListeners} from 'node:events'
import {diagnostics,historySnapshot,nativeEvent,observePlayback,playbackIntent} from '../playback-log.js'

globalThis.window=new EventTarget()
window.top=window
globalThis.document=Object.assign(new EventTarget(),{hidden:false})
globalThis.location=new URL('https://appassets.androidplatform.net/portable/')
const {notifyMedia,notifyTransfer,observeNative}=await import('../background.js')
let state, cancelled=false
const port={postMessage:s=>state=JSON.parse(s)}
window.dispatchEvent(Object.assign(new Event('message'),{
  data:'guuu-background-v2',ports:[port],origin:location.origin
}))
port.onmessage({data:'ready'})
const send=(name,generation=state.generation)=>port.onmessage({data:name+':'+generation})
const account=new AbortController()
const session={access:'reader',signal:account.signal,expires:Date.now()+60000}
const task={cancel(){cancelled=true}}
observeNative(nativeEvent)
diagnostics(true)
notifyTransfer(task,'running')
let active,plays=0
function track(){
  const controller=active=new AbortController()
  setMaxListeners(32,controller.signal)
  const intent=playbackIntent(session,controller.signal,()=>active===controller)
  const record=observePlayback(session,new EventTarget(),'audio/wav',controller.signal)
  const controls={
    pause(){intent.pause();notifyMedia('paused',controls)},
    play(){intent.play();if(intent.automatic()){plays++;notifyMedia('playing',controls)}},
    stop(){controller.abort();notifyMedia('off')}
  }
  notifyMedia('playing',controls)
  return {controller,intent,record}
}
try{
  const first=track()
  const old=state.generation
  send('pause')
  for(let i=0;i<20;i++){
    for(const hidden of [true,false]){
      document.hidden=hidden
      document.dispatchEvent(new Event('visibilitychange'))
      first.record(hidden?'mini':'restore')
      send('play',old)
      assert.equal(first.intent.automatic(),false)
      assert.equal(state.media,'paused')
    }
  }
  assert.equal(plays,0)
  assert.equal(historySnapshot().filter(row=>row.event==='visibilitychange').length,40)
  send('play')
  assert.equal(plays,1)
  const previous=state.generation
  const second=track()
  assert.equal(first.intent.automatic(),false)
  first.controller.abort()
  send('pause',previous)
  send('media-stop',previous)
  assert.equal(second.intent.automatic(),true)
  send('media-stop')
  assert.equal(second.intent.automatic(),false)
  assert.equal(state.transfer,true)
  assert.equal(cancelled,false)
  const third=track()
  session.expires=Date.now()
  send('play')
  assert.equal(third.intent.automatic(),false)
  assert.equal(plays,1)
  third.controller.abort()
  assert.equal(historySnapshot().at(-2).event,'expired')
  session.expires=Date.now()+60000
  const last=track()
  account.abort()
  send('play')
  assert.equal(last.intent.automatic(),false)
  assert.equal(plays,1)
  last.controller.abort()
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(historySnapshot().at(-1).event,'close')
}finally{
  active?.abort()
  notifyMedia('off')
  notifyTransfer(task,'done')
  diagnostics(false)
}
