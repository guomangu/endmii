import {fstatSync,readFileSync,readlinkSync} from 'node:fs'

const refused=()=>new Error('Saisie du mot de passe refusée ou interrompue.')
const maximum=4096

// Linux lab only. Shell pipes have no pathname. Node execFileSync(input)
// uses an unnamed connected Unix stream socket instead of a FIFO.
function anonymousInput(){
  if(process.platform!=='linux') return false
  const stat=fstatSync(0)
  const link=readlinkSync('/proc/self/fd/0')
  if(stat.isFIFO()) return link==='pipe:['+stat.ino+']'
  if(!stat.isSocket() || link!=='socket:['+stat.ino+']') return false
  return readFileSync('/proc/net/unix','utf8').split('\n').some(row=>{
    const fields=row.trim().split(/\s+/)
    return fields.length===7 && fields[4]==='0001' && fields[5]==='03' && fields[6]===String(stat.ino)
  })
}

export async function askPassword(confirm=false){
  const input=process.stdin
  const tty=input.isTTY===true
  if(!tty && !anonymousInput()) throw refused()
  const wasRaw=input.isRaw
  const bytes=Buffer.alloc(maximum*3)
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
  let length=0,first,result
  const prompt=()=>process.stderr.write(first?'Confirmez le mot de passe : ':'Mot de passe (12 caractères minimum) : ')
  function finishLine(){
    const value=decoder.decode(bytes.subarray(0,length))
    bytes.fill(0)
    length=0
    if(value.length<12 || value.length>maximum || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw refused()
    if(confirm && !first){
      first=value
      if(tty) prompt()
    }else{
      if(confirm && first!==value) throw refused()
      result=value
    }
  }
  return new Promise((resolve,reject)=>{
    const signals=['SIGINT','SIGTERM','SIGHUP','SIGQUIT','SIGTSTP']
    let done=false
    function restore(){
      bytes.fill(0)
      if(tty) input.setRawMode(wasRaw)
    }
    function end(){
      if(done) return
      done=true
      input.pause()
      input.off('data',read).off('end',end).off('error',abort).off('close',abort)
      for(const signal of signals) process.off(signal,abort)
      process.off('exit',restore)
      restore()
      if(tty) process.stderr.write('\n')
      if(result && !length) resolve(result)
      else reject(refused())
      first=result=undefined
    }
    function abort(){
      result=undefined
      end()
    }
    function read(chunk){
      try{
        for(const byte of chunk){
          if(result) throw refused()
          if(byte===10 || (tty && byte===13)){
            if(tty) process.stderr.write('\n')
            finishLine()
          }else if(tty && (byte===127 || byte===8)){
            while(length && (bytes[--length]&192)===128) {}
          }else{
            if(length===bytes.length || byte<32) throw refused()
            bytes[length++]=byte
          }
        }
        if(tty && result) end()
      }catch{ abort() }
      finally{ chunk.fill(0) }
    }
    for(const signal of signals) process.once(signal,abort)
    process.once('exit',restore)
    try{
      if(tty){
        input.setRawMode(true)
        prompt()
      }
      input.once('error',abort).once('end',end).once('close',abort).on('data',read)
    }catch{ abort() }
  })
}
