import * as Y from './yjs.mjs'

const maxState=256*1024, maxUpdate=32000, localLimit=12000, mergedLimit=36000
const empty=Uint8Array.of(0,0)
function check(ok){
  if(!ok) throw Error('Description de tâche invalide ou limite dépassée.')
}
function nameFor(id){
  check(typeof id==='string' && /^[a-f0-9]{32}$/.test(id))
  return 'description:'+id
}
// A delete-only Yjs transaction has no root name. Bind every delta to its
// task explicitly, inside the signed and encrypted project message.
function prefix(id){
  return Uint8Array.from(id.match(/../g),part=>parseInt(part,16))
}
function same(a,b){
  return a.length===b.length && a.every((v,i)=>v===b[i])
}
function text(value){
  check(typeof value==='string' && value.length<=mergedLimit && value.isWellFormed() &&
    !/[\x00-\x08\x0b-\x1f\x7f]/.test(value))
}
function inspect(bytes,name,delta){
  const {structs,ds}=Y.decodeUpdate(bytes)
  if(delta) check(structs.length<=1 && (structs.length || ds.clients.size))
  for(const item of structs){
    check(item instanceof Y.Item && item.parentSub===null && item.length>0 && item.length<=mergedLimit &&
      (item.parent===name || item.parent===null) && (!delta || item.id.clock===0) &&
      Number.isInteger(item.id.client) && item.id.client>=0 && item.id.client<=0xffffffff)
    if(item.content instanceof Y.ContentString) text(item.content.str)
    else check(!delta && item.content instanceof Y.ContentDeleted)
  }
  check(same(bytes,Y.mergeUpdates([bytes,empty])))
  return {structs,ds}
}
function verify(doc,name){
  check(!doc.store.pendingDs && !doc.store.pendingStructs)
  check(doc.share.size===1 && doc.share.has(name))
  const root=doc.getText(name)
  check(!root._map.size && root.length<=mergedLimit)
  const value=root.toString()
  text(value)
  return value
}

function withState(state,id,run){
  const name=nameFor(id),doc=new Y.Doc()
  try{
    if(state!==null){
      check(state instanceof Uint8Array && state.length>=2 && state.length<=maxState)
      inspect(state,name,false)
      Y.applyUpdate(doc,state)
      check(same(state,Y.encodeStateAsUpdate(doc)))
    }
    const root=doc.getText(name)
    return run(doc,root,verify(doc,name),name)
  }finally{doc.destroy()}
}

export function descriptionText(state,id){
  return withState(state,id,(_doc,_root,value)=>value)
}

export function editDescription(state,id,nextText){
  text(nextText)
  return withState(state,id,(doc,root,before,name)=>{
    check(nextText.length<=localLimit || nextText.length<before.length)
    // Compare Unicode code points but pass UTF-16 offsets to Y.Text.
    const prev=Array.from(before),next=Array.from(nextText)
    let start=0,end=0
    while(start<prev.length && prev[start]===next[start]) start++
    while(end<Math.min(prev.length,next.length)-start && prev.at(-1-end)===next.at(-1-end)) end++
    const index=prev.slice(0,start).join('').length
    const remove=prev.slice(start,prev.length-end).join('').length
    const insert=next.slice(start,next.length-end).join('')
    let delta
    doc.on('update',bytes=>{delta=bytes})
    doc.transact(()=>{
      if(remove) root.delete(index,remove)
      if(insert) root.insert(index,insert)
    })
    check(delta && delta.length+16<=maxUpdate && verify(doc,name)===nextText)
    check(Y.encodeStateAsUpdate(doc).length<=maxState)
    const result=new Uint8Array(delta.length+16)
    result.set(prefix(id))
    result.set(delta,16)
    return result
  })
}

// Yjs replaces split surrogate pairs with U+FFFD. Reject such boundaries
// before applying untrusted changes, including a deletion with no insertion.
function boundary(doc,client,clock){
  const length=Y.getState(doc.store,client)
  check(Number.isSafeInteger(clock) && clock>=0 && clock<=length)
  if(!clock || clock===length) return
  const item=Y.getItem(doc.store,Y.createID(client,clock))
  if(item.content instanceof Y.ContentString)
    check(!/[\udc00-\udfff]/.test(item.content.str[clock-item.id.clock]))
}

export function mergeDescription(state,id,update){
  check(update instanceof Uint8Array && update.length>=18 && update.length<=maxUpdate)
  return withState(state,id,(doc,_root,_before,name)=>{
    check(same(update.subarray(0,16),prefix(id)))
    const delta=update.subarray(16)
    const {structs,ds}=inspect(delta,name,true)
    for(const [client,ranges] of ds.clients){
      for(const {clock,len} of ranges){
        check(len>0)
        boundary(doc,client,clock)
        boundary(doc,client,clock+len)
      }
    }
    const item=structs[0]
    if(item){
      if(item.origin) boundary(doc,item.origin.client,item.origin.clock+1)
      if(item.rightOrigin){
        check(item.rightOrigin.clock<Y.getState(doc.store,item.rightOrigin.client))
        boundary(doc,item.rightOrigin.client,item.rightOrigin.clock)
      }
    }
    Y.applyUpdate(doc,delta)
    verify(doc,name)
    const result=Y.encodeStateAsUpdate(doc)
    check(result.length<=maxState)
    return result
  })
}
