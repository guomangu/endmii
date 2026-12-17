// Each track owns its Wasm heap. No filesystem, network or host environment.
const codecs=['mpeg4','msmpeg4v3','dca','ac3','eac3','mp3']
let compiled
function check(value){if(!value)throw Error('Paquet multimédia non décodable')}
export async function decoder(codec,extra=new Uint8Array(),width=0,height=0){
  const index=codecs.indexOf(codec)
  check(index>=0)
  compiled??=WebAssembly.compile(Uint8Array.from(atob(binary),c=>c.charCodeAt(0)))
  const module=await compiled
  const wasi=Object.fromEntries(WebAssembly.Module.imports(module).map(({name})=>[name,()=>8]))
  wasi.proc_exit=()=>{throw Error('Arrêt du décodeur')}
  let api=(await WebAssembly.instantiate(module,{wasi_snapshot_preview1:wasi})).exports
  api._initialize?.()
  function input(data,fn){
    const bytes=new Uint8Array(data.buffer??data,data.byteOffset??0,data.byteLength)
    check(api && bytes.length<=16777216)
    const p=api.malloc(bytes.length||1)
    check(p)
    try{
      new Uint8Array(api.memory.buffer,p,bytes.length).set(bytes)
      check(fn(p,bytes.length)>=0)
    }finally{api.free(p)}
  }
  input(extra,(p,n)=>api.setup(index,p,n,width,height))
  return {
    close(){api=null},
    decode(bytes,time=0){
      check(Number.isFinite(time))
      input(bytes,(p,n)=>api.submit(p,n,time))
      const frames=[]
      let size,total=0,next=time
      while((size=api.receive())>0){
        total+=size
        check(total<=67108864 && frames.length<256)
        const data=api.memory.buffer.slice(api.result(),api.result()+size)
        const pts=api.timestamp(),stamp=pts < -1e9 ? next : pts
        if(index>=2)next=stamp+size/(4*api.count_channels()*api.rate())
        frames.push(index<2?
          {time:stamp,width:api.width(),height:api.height(),rgba:new Uint8Array(data)}:
          {time:stamp,channels:api.count_channels(),rate:api.rate(),pcm:new Float32Array(data)})
      }
      check(size===0)
      return frames
    }
  }
}
