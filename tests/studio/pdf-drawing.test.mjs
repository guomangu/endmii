import test from 'node:test'
import assert from 'node:assert/strict'
import {drawShape,pdfPoint} from './pdf-drawing.js'

const bounds=[10,-20,110,180]
const canvas={width:400,height:200,getBoundingClientRect:()=>({left:50,top:25,width:200,height:50})}
// Crop offset (10,-20), clockwise 90 degrees, zoom 200%.
const rotated={scale:2,convertToViewportPoint:(x,y)=>[2*(y+20),2*(x-10)],
  convertToPdfPoint:(x,y)=>[y/2+10,x/2-20]}

test('Conversion du pointeur après rotation, zoom et redimensionnement CSS',()=>{
  const point=(clientX,clientY)=>pdfPoint(canvas,rotated,bounds,{clientX,clientY})
  assert.deepEqual(point(85,40),[40,15])
  assert.deepEqual(rotated.convertToViewportPoint(...point(85,40)),[70,60])
  assert.deepEqual(point(-500,200),[110,-20])
  assert.deepEqual(point(999,-20),[10,180])
  assert.throws(()=>point(NaN,0),RangeError)
  assert.throws(()=>pdfPoint({...canvas,height:0},rotated,bounds,{clientX:0,clientY:1}),RangeError)
})

function fixture(){
  const initial={fillStyle:'red',strokeStyle:'green',globalAlpha:0.2,lineWidth:11,
    globalCompositeOperation:'multiply',lineJoin:'bevel',lineCap:'butt',dash:[5]}
  const ctx=Object.assign(Object.create({
    save(){this.stack.push({...this})},
    restore(){Object.assign(this,this.stack.pop())},
    setLineDash(dash){this.dash=dash}
  }),initial)
  Object.defineProperty(ctx,'stack',{value:[]})
  return {target:{getContext:type=>{assert.equal(type,'2d');return ctx}},ctx,
    restored(){assert.equal(ctx.stack.length,0);assert.deepEqual({...ctx},initial)}}
}

test('Surlignage semi-transparent dans les deux sens et restitution du contexte',()=>{
  const {target,ctx,restored}=fixture()
  let calls=0
  Object.defineProperty(ctx,'fillRect',{value(...rect){
    calls++
    assert.deepEqual(rect,[70,60,80,40])
    assert.equal(this.globalAlpha,0.4)
    assert.equal(this.fillStyle,'#ffdc00')
  }})
  for (const [x,y,x2,y2] of [[40,15,60,55],[60,55,40,15]])
    drawShape(target,rotated,{type:'highlight',x,y,x2,y2})
  assert.equal(calls,2)
  restored()
})

test('Tracé indépendant, largeur en points et restauration même si le rendu échoue',t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'Path2D')
  t.after(()=>{if(original) Object.defineProperty(globalThis,'Path2D',original)
    else delete globalThis.Path2D})
  globalThis.Path2D=class {
    points=[]
    moveTo(...point){this.points=[point]}
    lineTo(...point){this.points.push(point)}
  }
  const {target,ctx,restored}=fixture()
  Object.defineProperty(ctx,'stroke',{value(path){
    assert.deepEqual(path.points,[[70,60],[150,100],[400,200]])
    assert.equal(this.lineWidth,6)
    assert.equal(this.lineJoin,'round')
    assert.equal(this.lineCap,'round')
    assert.equal(this.strokeStyle,'#1557b0')
    assert.equal(this.globalAlpha,1)
    assert.deepEqual(this.dash,[])
    throw Error('Interruption simulée')
  }})
  assert.throws(()=>drawShape(target,rotated,{type:'ink',points:[[40,15],[60,55],[110,180]]}),/Interruption simulée/)
  restored()
})
