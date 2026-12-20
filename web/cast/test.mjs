import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFile} from 'node:fs/promises'
import {installWebSender} from '../../portable/cast-web.js'

test('Émetteur isolé et récepteur simulé, aller-retour chiffré et origine vérifiée',async()=>{
  const origin='https://cast.test', idOwner='tv'
  const video={pause(){},play(){},removeAttribute(){},load(){}}
  let frame,listener,receive,stop,button,key,media,result,reads=0
  const ctx={
    addEventListener(){},start(){},stop(){},
    addCustomMessageListener(_,cb){receive=data=>{cb({senderId:idOwner,data});return vm.runInContext('queue',sandbox)}},
    sendCustomMessage(_,owner,msg){assert.equal(owner,idOwner);key=msg.key}
  }
  const sandbox=vm.createContext({
    document:{querySelector:()=>video},crypto,atob,Blob,setTimeout(){},setInterval(){},
    URL:{createObjectURL(blob){result=blob;return 'blob:test'}},
    cast:{framework:{CastReceiverContext:{getInstance:()=>ctx},system:{EventType:{},MessageType:{}}}}
  })
  vm.runInContext(await readFile(new URL('receiver.js',import.meta.url),'utf8'),sandbox)
  const source={postMessage(msg,target){assert.equal(target,origin);media=msg}}
  Object.assign(globalThis,{isSecureContext:true,location:{origin:'https://vault.test'},
    window:{addEventListener(_,fn){listener=fn},removeEventListener(){}},confirm:()=>true,
    document:{querySelector:()=>({content:origin}),createElement:()=>({style:{},contentWindow:source,remove(){}})}})
  const blob=new Blob(['média de test'])
  installWebSender({append(el){if(!button) button=el;else frame=el},closest:()=>({addEventListener(_,fn){stop=fn}})},
    {size:blob.size,read(){reads++;return blob}},new AbortController().signal,assert.fail)
  button.onclick()
  try{
    const id=vm.runInThisContext('crypto.randomUUID()')
    // Recover the session nonce from the frame URL as the sender would.
    const realId=frame.src.split('#')[1]
    await receive({id:realId,type:'hello'})
    const data={id:realId,type:'key',key}
    await listener({source,origin:'https://other.test',data})
    await listener({source:{},origin,data})
    await listener({source,origin,data:{...data,id}})
    assert.equal(reads,0)
    await listener({source,origin,data})
    assert.equal(reads,1)
    const enc=bytes=>Buffer.from(bytes).toString('base64')
    await receive({id:realId,type:'begin',iv:enc(media.iv),wrapped:enc(media.wrapped),size:media.data.byteLength})
    await receive({id:realId,type:'chunk',offset:0,data:enc(media.data)})
    await receive({id:realId,type:'end'})
    assert.equal(await result.text(),await blob.text())
  }finally{stop()}
})
