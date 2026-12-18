import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readContainerBlob,closingPosition} from '../viewer.js'

const part=4*1024**2
const entry={id:'film',size:part+3}

test('Repli natif après saut MKV, prélecture discontinue et effacement des blocs',async()=>{
  const header=new Uint8Array(part).fill(7)
  const tail=Uint8Array.of(1,2,3)
  const prefix=new Map([[1,tail]])
  const {signal}=new AbortController()
  const session={async *chunks(id,index,control){
    assert.equal(id,entry.id)
    assert.equal(index,0)
    assert.equal(control.signal,signal)
    yield header
    assert.fail('Le dernier bloc est en cache')
  }}
  const file=await readContainerBlob(session,entry,prefix,signal)
  assert.equal(file.size,entry.size)
  assert.deepEqual(new Uint8Array(await file.slice(-4).arrayBuffer()),Uint8Array.of(7,1,2,3))
  assert.equal(prefix.size,0)
  assert.ok(!header.some(Boolean) && !tail.some(Boolean))
})

test('Arrêt AVI ou retrait pendant une lecture tardive, aucun Blob livré',async()=>{
  for(const reason of ['close','withdraw']){
    const view=new AbortController(),grant=new AbortController()
    const bytes=new Uint8Array(part).fill(1), tail=Uint8Array.of(1,2,3)
    const prefix=new Map([[1,tail]])
    const session={fileSignal:()=>grant.signal,async *chunks(){
      if(reason==='close') view.abort()
      else grant.abort()
      yield bytes
    }}
    await assert.rejects(readContainerBlob(session,entry,prefix,view.signal),{name:'AbortError'})
    assert.ok(!bytes.some(Boolean) && !tail.some(Boolean))
    assert.equal(prefix.size,0)
  }
})

test('Aucun repli Blob pour un grand film ou un bloc incomplet',async()=>{
  const {signal}=new AbortController()
  const bytes=Uint8Array.of(1)
  let calls=0
  const session={async *chunks(){calls++;yield bytes}}
  await assert.rejects(readContainerBlob(session,{size:256*1024**2+1},new Map(),signal),RangeError)
  assert.equal(calls,0)
  await assert.rejects(readContainerBlob(session,entry,new Map(),signal))
  assert.equal(bytes[0],0)
})

test('Fermeture en cours de changement de piste, avant métadonnées ou en fin de film',()=>{
  const player={currentTime:0,ended:false}
  assert.equal(closingPosition({player}),undefined)
  assert.equal(closingPosition({player,switchPosition:128.5}),128.5)
  player.currentTime=154
  assert.equal(closingPosition({ready:true,player}),154)
  player.ended=true
  assert.equal(closingPosition({ready:true,player}),0)
})
