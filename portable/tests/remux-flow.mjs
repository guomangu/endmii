import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import test from 'node:test'
import {openRemux,createBlockReader,opusClock} from '../remux.js'

function movie(){
  const dir=mkdtempSync(join(tmpdir(),'guuu-mkv-'))
  try{
    const path=join(dir,'film.mkv')
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=320x180:r=10:d=40',
      '-c:v','libx264','-preset','ultrafast','-g','330','-sc_threshold','0','-force_key_frames','5,36','-threads','1',path])
    const video=execFileSync('ffmpeg',['-v','error','-i',path,'-map','0:v','-c:v','copy','-f','data','pipe:1'])
    return {bytes:new Uint8Array(readFileSync(path)),video}
  }finally{rmSync(dir,{recursive:true})}
}
const {bytes,video}=movie()
const entry={id:'film',name:'film.mkv',size:bytes.length}
const session={async *chunks(id,index){
  assert.equal(id,'film')
  assert.equal(index,0)
  yield bytes
}}
async function until(check){
  for(let n=0;n<100;n++){
    if(check()) return
    await wait(20)
  }
  assert.fail('Le producteur ne publie plus de fragments.')
}
class BufferMock extends EventTarget{
  fragments=[]
  end=0
  get buffered(){return {length:this.end?1:0,start:()=>0,end:()=>this.end}}
  appendBuffer(data){
    assert.ok(!this.updating)
    const bytes=Buffer.from(data)
    if(bytes.includes('mdat')){
      this.fragments.push(bytes)
      this.end=[5,36,40][this.fragments.length-1]
    }
    this.updating=true
    queueMicrotask(()=>{
      this.updating=false
      this.dispatchEvent(new Event('updateend'))
    })
  }
}
async function playback(t,buffer){
  const player=Object.assign(new EventTarget(),{currentTime:0})
  class Media extends EventTarget{
    static isTypeSupported(){return true}
    readyState='open'
    addSourceBuffer(){return buffer}
    endOfStream(){this.readyState='ended'}
  }
  const old=URL.createObjectURL
  globalThis.MediaSource=Media
  URL.createObjectURL=media=>{
    queueMicrotask(()=>media.dispatchEvent(new Event('sourceopen')))
    return 'blob:mock'
  }
  t.after(()=>{URL.createObjectURL=old;delete globalThis.MediaSource})
  const errors=[]
  const transport=await openRemux(session,entry,player,undefined,{onError:error=>errors.push(error)})
  t.after(()=>transport.close())
  await transport.start()
  return {player,errors,transport}
}

test('MKV • ne pas bloquer à 5 s quand le prochain fragment exige une image clé à 36 s',async t=>{
  const buffer=new BufferMock()
  const {player,errors}=await playback(t,buffer)
  await until(()=>buffer.fragments.length>=1)
  player.currentTime=5
  await until(()=>buffer.fragments.length>=2)
  assert.equal(buffer.fragments.length,2)
  assert.ok(buffer.fragments.every(data=>data.includes('moof')))
  player.currentTime=16
  await until(()=>buffer.fragments.length===3)
  assert.deepEqual(errors,[])
  // The fragment headers change, the original H.264 payload must not.
  const packets=buffer.fragments.map(data=>data.subarray(data.indexOf('mdat')+4))
  assert.deepEqual(Buffer.concat(packets),video)
})

test('MKV • évincer uniquement avant une frontière décodable et réessayer une fois',async t=>{
  const removed=[]
  let retry
  const buffer=new class extends BufferMock{
    appendBuffer(data){
      if(this.fragments.length===2){
        if(!retry){
          retry=data
          throw new DOMException('Full','QuotaExceededError')
        }
        assert.equal(data,retry)
      }
      super.appendBuffer(data)
    }
    remove(start,end){
      removed.push([start,end])
      queueMicrotask(()=>this.dispatchEvent(new Event('updateend')))
    }
  }()
  const {player,errors}=await playback(t,buffer)
  await until(()=>buffer.fragments.length===2)
  player.currentTime=16
  await until(()=>buffer.fragments.length===3 || errors.length>0)
  assert.deepEqual(errors,[])
  assert.deepEqual(removed,[[0,4.999]])
})

test('MKV • fermer pendant la régulation coupe la production sans erreur tardive',async t=>{
  const buffer=new BufferMock()
  const {player,errors,transport}=await playback(t,buffer)
  await until(()=>buffer.fragments.length===2)
  transport.close()
  player.currentTime=17
  await wait(300)
  assert.equal(buffer.fragments.length,2)
  assert.deepEqual(errors,[])
})

test('MKV • deux recherches pendant une suppression attendent la libération du tampon',async t=>{
  const buffer=new BufferMock()
  const {player,errors}=await playback(t,buffer)
  await until(()=>buffer.fragments.length===2)
  buffer.updating=true
  let aborts=0
  buffer.abort=()=>{aborts++;throw new DOMException('remove','InvalidStateError')}
  for(const time of [38,39]){
    player.currentTime=time
    player.dispatchEvent(new Event('seeking'))
  }
  await wait(40)
  assert.equal(aborts,0)
  assert.deepEqual(errors,[])
  assert.equal(buffer.fragments.length,2)
  buffer.updating=false
  buffer.dispatchEvent(new Event('updateend'))
  await until(()=>buffer.fragments.length>2)
  assert.deepEqual(errors,[])
})

const part=4*1024**2
const hd={...entry,size:part*2+37}

test('MKV · deux blocs en avance, partagés entre pistes, sans dépasser la fin',async()=>{
  const calls=[]
  const gate=Promise.withResolvers()
  const block=createBlockReader({async *chunks(id,i){
    calls.push(i)
    await gate.promise
    yield new Uint8Array(i===2 ? 37 : part)
  }},hd,new AbortController().signal,new Map(),()=>{})
  const first=block(0)
  await wait(0)
  assert.deepEqual(calls,[0,1,2])
  const audio=block(1),video=block(1)
  gate.resolve()
  assert.equal((await first).length,part)
  assert.equal(await audio,await video)
  assert.equal((await block(2)).length,37)
  assert.deepEqual(calls,[0,1,2])
})

test('MKV · un échec anticipé ne condamne pas la lecture suivante',async()=>{
  let attempts=0
  const block=createBlockReader({async *chunks(id,i){
    if(i===1 && ++attempts===1) throw new Error('interruption')
    yield new Uint8Array(i===2 ? 37 : part)
  }},hd,new AbortController().signal,new Map(),()=>{})
  await block(0)
  await wait(0)
  assert.equal(attempts,1)
  assert.equal((await block(1)).length,part)
  assert.equal(attempts,2)
})

test('MKV · la fermeture interrompt aussi les lectures anticipées',async()=>{
  const life=new AbortController(),signals=[]
  const block=createBlockReader({async *chunks(id,i,{signal}){
    signals.push(signal)
    await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
  }},hd,life.signal,new Map(),()=>{})
  const first=block(0)
  await wait(0)
  life.abort()
  await assert.rejects(first,{name:'AbortError'})
  assert.equal(signals.length,3)
  assert.ok(signals.every(signal=>signal.aborted))
})

test('Opus · 250 paquets de 20 ms ne valent pas 250 lots de 5 s',()=>{
  const clock=opusClock()
  for(let i=0;i<500;i++){
    const packet={timestamp:12.5+5*Math.floor(i/250),duration:5,data:Uint8Array.of(0xf8)}
    clock(packet)
    assert.equal(packet.timestamp,12.5+i/50)
    assert.equal(packet.duration,0.02)
  }
})

test('Opus · trames multiples, pré-décalage et reprise avec une nouvelle horloge',()=>{
  const clock=opusClock()
  const packet={timestamp:-0.0065,data:Uint8Array.of(0x19)}
  clock(packet)
  assert.equal(packet.duration,0.12)
  const next={timestamp:999,data:Uint8Array.of(0x83,4)}
  clock(next)
  assert.equal(next.timestamp,0.12-0.0065)
  assert.equal(next.duration,0.01)
  assert.throws(()=>clock({data:Uint8Array.of(0x1b,3)}))
  assert.throws(()=>clock({data:Uint8Array.of(0x83)}))
  opusClock()(packet)
  assert.equal(packet.timestamp,-0.0065)
})
