// Matroska S_HDMV/PGS. Only consume packets already authenticated by the player.
// Keep RLE, not bitmaps, for seeks. Decode only the currently visible composition.
const MiB=1024**2, maxObject=MiB, maxPixels=2*MiB, budget=6*MiB
function check(value){if(!value) throw new Error('Données PGS invalides.')}
function word(data,i){check(i+2<=data.length);return data[i]*256+data[i+1]}

function updatePalette(data,prior){
  check(data.length>=2 && data.length<=1282 && (data.length-2)%5===0)
  const rgba=prior?.slice()||new Uint8ClampedArray(1024)
  for(let i=2;i<data.length;i+=5){
    const j=data[i]*4,y=1.164*(data[i+1]-16),cr=data[i+2]-128,cb=data[i+3]-128
    rgba[j]=y+1.793*cr
    rgba[j+1]=y-0.533*cr-0.213*cb
    rgba[j+2]=y+2.112*cb
    rgba[j+3]=data[i+4]
  }
  return rgba
}

function decode({bytes,width,height},palette,crop){
  const [left,top,w,h]=crop||[0,0,width,height]
  check(w>0 && h>0 && left+w<=width && top+h<=height)
  const pixels=new Uint8ClampedArray(w*h*4)
  const output=new Uint32Array(pixels.buffer),colors=new Uint32Array(palette.buffer)
  let x=0,y=0,i=0
  while(i<bytes.length){
    check(y<height)
    let color=bytes[i++],length=1
    if(color===0){
      check(i<bytes.length)
      const code=bytes[i++]
      if(code===0){check(x===width);x=0;y++;continue}
      length=code&63
      if(code&64){check(i<bytes.length);length=length*256+bytes[i++]}
      if(code&128){check(i<bytes.length);color=bytes[i++]}
    }
    check(length>0 && x+length<=width)
    if(y>=top && y<top+h && x<left+w && x+length>left){
      const offset=(y-top)*w-left
      output.fill(colors[color],offset+Math.max(x,left),offset+Math.min(x+length,left+w))
    }
    x+=length
  }
  check(y===height || (y===height-1 && x===width))
  return {pixels,w,h}
}

// One instance per track. A presentation starts with PCS and ends at END.
// An empty display set replaces the previous picture, including after a seek.
export function createPgs(player,container,signal,track){
  const objects=new Map(),palettes=new Map(),cues=[],layers=[]
  let pending,fragment,current,used=0,closed=false
  const allowed=()=>!closed && !signal?.aborted
  function hide(){
    for(const layer of layers) layer.canvas.remove()
    layers.length=0
    current=undefined
  }
  function position(){
    if(!current || !layers.length) return
    const width=player.clientWidth,height=player.clientHeight
    const aspect=player.videoWidth && player.videoHeight ? player.videoWidth/player.videoHeight : current.width/current.height
    const w=Math.min(width,height*aspect),h=w/aspect
    const left=player.offsetLeft+(width-w)/2,top=player.offsetTop+(height-h)/2
    for(const {canvas,x,y} of layers){
      canvas.style.left=(left+x*w/current.width)+'px'
      canvas.style.top=(top+y*h/current.height)+'px'
      canvas.style.width=canvas.width*w/current.width+'px'
      canvas.style.height=canvas.height*h/current.height+'px'
    }
  }
  function show(){
    if(!allowed() || player.seeking || player.ended || (track && track.mode!=='showing')) return hide()
    const time=player.currentTime
    let low=0,high=cues.length
    while(low<high){
      const mid=(low+high)>>1
      if(cues[mid].time<=time) low=mid+1
      else high=mid
    }
    const cue=cues[low-1]
    if(!cue || time>=cue.end || !cue.items.length) return hide()
    if(current===cue) return
    hide()
    current=cue
    try{
      for(const {object,crop,x,y} of cue.items){
        const {pixels,w,h}=decode(object,cue.palette,crop)
        const canvas=document.createElement('canvas')
        canvas.className='guuu-pgs'
        canvas.setAttribute('aria-hidden','true')
        canvas.width=w;canvas.height=h
        canvas.style.position='absolute'
        canvas.style.pointerEvents='none'
        canvas.getContext('2d').putImageData(new ImageData(pixels,w,h),0,0)
        layers.push({canvas,x,y})
        container.append(canvas)
      }
      position()
    }catch{hide();cue.items=[]}
  }
  function presentation(data,time,end){
    const width=word(data,0),height=word(data,2),number=word(data,5)
    check(width && height && width<=4096 && height<=2160 && data[10]<=2)
    if(data[7]&128){objects.clear();palettes.clear()}
    fragment=undefined
    const items=[]
    let cursor=11
    for(let i=0;i<data[10];i++){
      const id=word(data,cursor),flags=data[cursor+3],x=word(data,cursor+4),y=word(data,cursor+6)
      cursor+=8
      let crop
      if(flags&128){
        crop=[0,2,4,6].map(offset=>word(data,cursor+offset))
        cursor+=8
      }
      items.push({id,x,y,crop})
    }
    check(cursor===data.length)
    pending={time,end,width,height,number,paletteId:data[9],items}
  }
  function objectData(data){
    const id=word(data,0),version=data[2],flags=data[3]
    let start=4
    if(flags&128){
      const size=data[4]*65536+word(data,5)-4,width=word(data,7),height=word(data,9)
      check(width && height && width<=4096 && height<=2160 && width*height<=maxPixels)
      check(size>0 && size<=maxObject)
      fragment={id,version,width,height,size,parts:[],length:0}
      start=11
    }
    const item=fragment
    check(item && item.id===id && item.version===version && item.parts.length<128)
    const length=data.length-start
    check(length>0 && item.length+length<=item.size)
    item.parts.push(data.slice(start))
    item.length+=length
    if(flags&64){
      check(item.length===item.size)
      const bytes=new Uint8Array(item.size)
      let cursor=0
      for(const part of item.parts){bytes.set(part,cursor);cursor+=part.length}
      if(objects.size>=4 && !objects.has(id)) objects.delete(objects.keys().next().value)
      objects.set(id,{width:item.width,height:item.height,bytes})
      fragment=undefined
    }
  }
  function commit(){
    const cue=pending
    pending=undefined
    check(!fragment)
    cue.palette=palettes.get(cue.paletteId)
    let size=1536
    for(const item of cue.items){
      const object=objects.get(item.id)
      check(object && cue.palette)
      check(item.x+(item.crop?.[2]??object.width)<=cue.width && item.y+(item.crop?.[3]??object.height)<=cue.height)
      item.object=object
      size+=object.bytes.length
    }
    cue.size=size
    let i=cues.length
    while(i && cues[i-1].time>cue.time) i--
    if(i && cues[i-1].time===cue.time){
      const old=cues[i-1]
      if(old.number===cue.number) return
      used-=old.size
      cues.splice(--i,1)
    }
    cues.splice(i,0,cue)
    used+=size
    while(used>budget || cues.length>2048){
      // Keep the most recent packet even when refilling an earlier range.
      const removed=cues[0]===cue?cues.pop():cues.shift()
      used-=removed.size
    }
    show()
  }
  function push(bytes,time,end){
    if(!allowed() || !(bytes instanceof Uint8Array) || bytes.length>2*MiB || !Number.isFinite(time) || time<0) return
    try{
      let count=0
      for(let p=0;p<bytes.length;){
        const type=bytes[p],length=word(bytes,p+1)
        p+=3
        check(++count<=256 && p+length<=bytes.length)
        const data=bytes.subarray(p,p+length)
        p+=length
        if(type===0x16) presentation(data,time,Number.isFinite(end)&&end>time?end:time+30)
        else if(pending){
          if(type===0x14){
            check(data[0]<8)
            palettes.set(data[0],updatePalette(data,palettes.get(data[0])))
          }else if(type===0x15) objectData(data)
          else if(type===0x80){check(!length);commit()}
        }
      }
    }catch{pending=fragment=undefined;objects.clear();palettes.clear()}
  }
  function reset(){
    hide()
    pending=fragment=undefined
    cues.length=used=0
    objects.clear();palettes.clear()
  }
  const events={timeupdate:show,seeked:show,seeking:hide,ended:hide,emptied:hide,resize:position,loadedmetadata:show}
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(position):null
  function close(){
    if(closed) return
    closed=true
    reset()
    observer?.disconnect()
    for(const [name,listener] of Object.entries(events)) player.removeEventListener(name,listener)
    player.textTracks?.removeEventListener('change',show)
    signal?.removeEventListener('abort',close)
  }
  if(allowed()){
    observer?.observe(player)
    for(const [name,listener] of Object.entries(events)) player.addEventListener(name,listener)
    player.textTracks?.addEventListener('change',show)
    signal?.addEventListener('abort',close,{once:true})
  }
  return {push,reset,close}
}
