import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createPgs} from '../pgs.js'

const word=n=>[n>>8,n&255]
const segment=(id,...body)=>[id,...word(body.length),...body]
const pcs=(number,count=1,crop=[])=>segment(22,...word(320),...word(180),16,...word(number),128,0,0,count,
  ...(count?[0,0,0,crop.length?128:0,...word(110),...word(120),...crop.flatMap(word)]:[]))
const palette=segment(20,0,0,1,235,128,128,255,2,16,128,128,128)
const end=segment(128)
const start=(bytes,width=4,height=1,flags=192,size=bytes.length)=>segment(21,0,0,0,flags,0,...word(size+4),...word(width),...word(height),...bytes)
function fixture(t){
  const layers=new Set()
  const player=Object.assign(new EventTarget(),{currentTime:0,clientWidth:640,clientHeight:480,
    videoWidth:320,videoHeight:180,offsetLeft:0,offsetTop:0,textTracks:new EventTarget()})
  const container={append(canvas){layers.add(canvas)}}
  const controller=new AbortController(),track={mode:'showing'}
  const pgs=createPgs(player,container,controller.signal,track)
  const saved={document:globalThis.document,ImageData:globalThis.ImageData}
  globalThis.document={createElement(){return {style:{},setAttribute(){},remove(){layers.delete(this)},
    getContext(){return {putImageData:data=>{this.pixels=data.pixels}}}}}}
  globalThis.ImageData=class{constructor(pixels){this.pixels=pixels}}
  t.after(()=>{
    pgs.close()
    for(const [k,v] of Object.entries(saved)){if(v===undefined) delete globalThis[k];else globalThis[k]=v}
  })
  return {player,track,layers,controller,pgs,push:(time,...parts)=>pgs.push(Uint8Array.from(parts.flat()),time),
    at(time,event='timeupdate'){player.currentTime=time;player.dispatchEvent(new Event(event));return [...layers][0]}}
}

test('PGS fragmenté, palette, composition vide, seek et annulation',t=>{
  const {player,track,layers,controller,pgs,push,at}=fixture(t)
  function packet(){
    push(1,pcs(1),palette,start([1,0],4,1,128,6))
    push(1,segment(21,0,0,0,64,131,2,0,0),end)
  }
  packet()
  push(8,pcs(2,0),end)
  assert.equal(at(0),undefined)
  const canvas=at(2)
  assert.deepEqual([...canvas.pixels],[255,255,255,255,...Array(3).fill([0,0,0,128]).flat()])
  assert.equal(canvas.style.left,'220px')
  assert.equal(canvas.style.top,'300px')
  packet()
  assert.equal(layers.size,1)
  assert.equal(at(8),undefined)
  assert.ok(at(4,'seeked'))
  assert.equal(at(4,'seeking'),undefined)
  track.mode='disabled'
  assert.equal(at(2,'seeked'),undefined)
  track.mode='showing'
  player.textTracks.dispatchEvent(new Event('change'))
  assert.equal(layers.size,1)
  controller.abort()
  packet()
  assert.equal(at(2),undefined)
  pgs.close()
})

test('PGS HD, répétition longue, recadrage et durée explicite',t=>{
  const {pgs,at}=fixture(t)
  const bytes=Array(24).fill([0,192,100,1,0,0]).flat()
  pgs.push(Uint8Array.from([...pcs(0,1,[10,4,50,12]),...palette,...start(bytes,100,24),...end]),10,17)
  const canvas=at(11)
  assert.equal(canvas.width,50)
  assert.equal(canvas.height,12)
  assert.ok(canvas.pixels.every(x=>x===255))
  assert.equal(at(17),undefined)
  pgs.reset()
  assert.equal(at(12),undefined)
})

test('PGS malformé, dépassements, fin absente et reprise',t=>{
  const {push,at,pgs}=fixture(t)
  for(const item of [start([1],65535,65535),start([0,132]),start([0,133,1,0,0]),
    start([0,0]),start([1],4,1,192,999),segment(21,0,0,0,64,1),[21,255,255]]){
    push(1,pcs(1),palette,item,end)
    assert.equal(at(2),undefined)
  }
  push(3,pcs(2),palette,start([0,132,1,0,0]),end)
  assert.ok(at(4))
  assert.equal(at(34),undefined)
  pgs.reset()
  for(let i=0;i<2100;i++) push(i,pcs(i),palette,start([0,132,1,0,0]),end)
  assert.equal(at(0),undefined)
  assert.ok(at(2099))
})
