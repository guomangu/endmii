import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {DOMParser,Element} from '@xmldom/xmldom'
import {open} from '../../portable/engine.js'
import {exportFiles} from '../../portable/export-files.js'
import {validate,check,readText,atomic,collect,destination,checkpoints} from './disk.mjs'

process.umask(0o077)
if(!('childElementCount' in Element.prototype))
  Object.defineProperty(Element.prototype,'childElementCount',{get(){return this.children.length}})
globalThis.DOMParser=class {
  parseFromString(text,type){
    check(!/<!DOCTYPE|<!ENTITY/i.test(text))
    return new DOMParser({onError(){throw new Error('Invalid XML')}}).parseFromString(text,type)
  }
}

async function input(){
  let bytes=0
  const parts=[]
  for await(const part of process.stdin){
    bytes+=part.length
    check(bytes<=65536)
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

let blocker
function inhibit(enabled){
  if(!enabled){
    blocker?.stdin?.end()
    blocker=undefined
  }else if(!blocker){
    blocker=spawn('/usr/bin/systemd-inhibit',['--what=sleep','--mode=block','--who=GUUU',
      '--why=Transfert en cours','/usr/bin/cat'],{env:{},stdio:['pipe','ignore','ignore']})
    blocker.on('error',()=>{})
    blocker.stdin?.on('error',()=>{})
    blocker.unref()
  }
}

const messages={
  running:'Transfert en cours.', paused:'Transfert en pause.',
  complete:'Transfert terminé.', cancelled:'Transfert annulé.',
  failed:'Échec du transfert. Vérifiez le compte, le dossier et la connexion.'
}
async function main(){
  const {request,directory,runtime,storage}=await input()
  validate(runtime,true)
  const {mode,password,...config}=request
  check(['import','export'].includes(mode))
  const status={mode,done:0,total:0}
  const controller=new AbortController()
  const {signal}=controller
  let session,poll,failed=false,updated=0
  function publish(state,message=messages[state]){
    Object.assign(status,{state,message})
    atomic(runtime,'status.json',JSON.stringify(status))
    updated=Date.now()
  }
  function command(){
    const action=readText(runtime,'command',16)?.trim()
    if(action==='cancel')controller.abort()
    else if(action==='pause'&&status.state!=='paused'){publish('paused');inhibit(false)}
    else if(action==='resume'&&status.state==='paused'){publish('running');inhibit(true)}
  }
  async function wait(){
    command()
    while(status.state==='paused'&&!signal.aborted)await delay(200)
    signal.throwIfAborted()
  }
  const control={signal,wait,progress(done,total){
    Object.assign(status,{done,total})
    if(Date.now()-updated>=250)publish(status.state)
  }}
  try{
    publish('running','Connexion au coffre…')
    validate(storage,true)
    validate(directory)
    for(const dir of [runtime,storage])
      check(dir!==directory&&!dir.startsWith(directory+'/')&&!directory.startsWith(dir+'/'))
    Object.defineProperty(globalThis,'localStorage',{value:checkpoints(storage),configurable:true})
    inhibit(true)
    poll=setInterval(()=>{
      try{command()}catch{failed=true;controller.abort()}
    },200)
    await wait()
    const files=mode==='import'?await collect(directory,wait):null
    await wait()
    session=await open(config,password,{signal})
    await wait()
    publish('running')
    if(files)await session.upload('',files,()=>{},control)
    else{
      const entries=session.view().entries
      check(entries.filter(e=>!e.folder).length<=10000)
      await exportFiles(session,entries.filter(e=>!e.parent),destination(directory,storage),control)
    }
    publish('complete')
  }catch{
    publish(signal.aborted&&!failed?'cancelled':'failed')
    process.exitCode=1
  }finally{
    clearInterval(poll)
    inhibit(false)
    session?.lock()
  }
}

main().catch(()=>{process.exitCode=1})
