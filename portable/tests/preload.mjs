import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prefetch,bufferedChunks,discardPrefix} from '../play-queue.js'

const part=4*1024**2
const entry={id:'fixture',name:'test.mp3',size:13*part}
test('Prélecture de douze blocs maximum et reprise au premier bloc manquant',async()=>{
  const starts=[]
  const session={async *chunks(id,start){
    starts.push(start)
    for(let i=start;i<13;i++){
      const bytes=new Uint8Array(part)
      bytes[0]=i
      yield bytes
    }
  }}
  const task=prefetch(session,entry)
  await task.ready
  const blocks=task.take()
  assert.equal(blocks.size,12)
  let count=0
  for await(const bytes of bufferedChunks(session,entry.id,0,new AbortController(),blocks,entry.size))
    assert.equal(bytes[0],count++)
  assert.equal(count,13)
  assert.deepEqual(starts,[0,12])
  assert.equal(blocks.size,0)
})
test('Titre entièrement prêt, aucune nouvelle requête et effacement au verrouillage',async()=>{
  const controller=new AbortController()
  let calls=0,last
  const session={signal:controller.signal,async *chunks(){
    calls++
    last=Uint8Array.of(42)
    yield last
  }}
  const small={...entry,size:1}
  const task=prefetch(session,small)
  await task.ready
  const blocks=task.take()
  for await(const chunk of bufferedChunks(session,small.id,0,controller,blocks,1)) assert.equal(chunk[0],42)
  assert.equal(calls,1)
  const pending=prefetch(session,small)
  await pending.ready
  controller.abort()
  assert.equal(last[0],0)
  assert.equal(pending.take().size,0)
  discardPrefix(blocks)
})
test('La prélecture exclut les documents et annule une requête en cours',async()=>{
  let aborted=false
  const session={async *chunks(id,index,{signal}){
    await new Promise(resolve=>signal.addEventListener('abort',()=>{aborted=true;resolve()}))
  }}
  assert.equal(prefetch(session,{...entry,name:'note.txt'}),undefined)
  const task=prefetch(session,entry)
  task.cancel()
  await task.ready
  assert.ok(aborted)
})
