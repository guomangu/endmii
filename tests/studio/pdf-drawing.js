// Store PDF coordinates only. CSS resizing and page rotation are view concerns.
export function pdfPoint(canvas,viewport,bounds,event) {
  const {left,top,width,height}=canvas.getBoundingClientRect()
  const [x0,y0,x1,y1]=bounds
  if (![left,top,width,height,canvas.width,canvas.height,event.clientX,event.clientY,
        x0,y0,x1,y1].every(Number.isFinite) ||
      width<=0 || height<=0 || canvas.width<=0 || canvas.height<=0 || x0>=x1 || y0>=y1)
    throw new RangeError('Zone de dessin PDF invalide.')
  const [x,y]=viewport.convertToPdfPoint(
    (event.clientX-left)*canvas.width/width,
    (event.clientY-top)*canvas.height/height)
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError('Point PDF invalide.')
  return [Math.max(x0,Math.min(x1,x)),Math.max(y0,Math.min(y1,y))]
}

export function drawShape(target,viewport,note) {
  const ctx=target.getContext('2d')
  ctx.save()
  try {
    ctx.globalCompositeOperation='source-over'
    if (note.type==='highlight') {
      const [x,y]=viewport.convertToViewportPoint(note.x,note.y)
      const [x2,y2]=viewport.convertToViewportPoint(note.x2,note.y2)
      ctx.fillStyle='#ffdc00'
      ctx.globalAlpha=0.4
      ctx.fillRect(Math.min(x,x2),Math.min(y,y2),Math.abs(x2-x),Math.abs(y2-y))
    } else if (note.type==='ink') {
      // Canvas save/restore does not preserve the current path.
      const path=new Path2D()
      note.points.forEach(([x,y],i)=>{
        const point=viewport.convertToViewportPoint(x,y)
        if (i===0) path.moveTo(...point)
        else path.lineTo(...point)
      })
      ctx.globalAlpha=1
      ctx.strokeStyle='#1557b0'
      ctx.lineWidth=3*viewport.scale
      ctx.lineCap=ctx.lineJoin='round'
      ctx.setLineDash([])
      ctx.stroke(path)
    } else throw new TypeError('Tracé PDF inconnu.')
  } finally { ctx.restore() }
}
