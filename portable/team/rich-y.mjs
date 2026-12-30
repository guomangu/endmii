// Append-only block descriptors and one independent Y.Text per editable cell.
// No HTML, object attributes, map assignment or replacement of a shared block.
import * as Y from './yjs.mjs'

const cells={heading:1,paragraph:1,list:3,table:4}
const descriptor=/^(heading|paragraph|list|table):([0-9a-f]{32})$/
const field=/^rich:[0-9a-f]{32}:[0-3]$/
const first='paragraph:'+'0'.repeat(32)
// Keep capacity for three replicas editing offline at the local ceiling.
// A merged document over the editing ceiling can still be shortened.
const limit=64000, mergedLimit=3*limit
const blockLimit=128, mergedBlocks=3*blockLimit
function check(ok){
  if(!ok) throw Error('Document riche collaboratif invalide ou limite dépassée.')
}
function text(value){
  check(typeof value==='string' && value.length<=mergedLimit && value.isWellFormed() &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))
}
const address=(id,n)=>'rich:'+id+':'+n

// An incremental insertion may inherit its parent from a neighbouring item.
// The caller must additionally apply it on a disposable copy and readRich it.
export function checkRichUpdate(update){
  check(update instanceof Uint8Array && update.length>1 && update.length<=660000)
  const {structs,ds}=Y.decodeUpdate(update)
  check((structs.length || ds.clients.size) && structs.length<=mergedLimit)
  for(const item of structs){
    check(item instanceof Y.Item && item.parentSub===null && item.length>0)
    const {content,parent}=item
    if(content instanceof Y.ContentAny){
      check((parent===null || parent==='rich') && item.length<=mergedBlocks)
      for(const value of content.getContent()) check(typeof value==='string' && descriptor.test(value))
    }else{
      check(parent===null || (typeof parent==='string' && field.test(parent)))
      if(content instanceof Y.ContentString) text(content.str)
      else check(content instanceof Y.ContentDeleted)
    }
  }
  const normalized=Y.mergeUpdates([update,Uint8Array.of(0,0)])
  check(normalized.length===update.length && normalized.every((v,i)=>v===update[i]))
}

function structure(root,blocks){
  check(root._map.size===0)
  for(let item=root._start;item;item=item.right){
    if(blocks) check(!item.deleted && item.content instanceof Y.ContentAny)
    else check(item.content instanceof Y.ContentString ||
      (item.deleted && item.content instanceof Y.ContentDeleted))
  }
}

export function readRich(doc){
  check(!doc.store.pendingDs && !doc.store.pendingStructs)
  const plain=doc.share.get('text')
  if(!doc.share.has('rich')){
    check(doc.share.size===(plain?1:0))
    if(plain) structure(plain,false)
    return null
  }
  check(!plain || (!plain._start && !plain._map.size))
  const root=doc.getArray('rich')
  check(root.length>=1 && root.length<=mergedBlocks && root.get(0)===first)
  structure(root,true)
  const seen=new Set(),allowed=new Set(['rich','text'])
  let remaining=mergedLimit
  const blocks=root.toArray().map(value=>{
    check(typeof value==='string' && descriptor.test(value))
    const [type,id]=value.split(':')
    check(!seen.has(id))
    seen.add(id)
    const values=Array.from({length:cells[type]},(_,n)=>{
      const path=address(id,n)
      allowed.add(path)
      if(!doc.share.has(path)) return ''
      const source=doc.getText(path)
      structure(source,false)
      remaining-=source.length
      check(remaining>=0)
      const value=source.toString()
      text(value)
      return value
    })
    if(type==='list') return {id,type,items:values}
    if(type==='table') return {id,type,rows:[values.slice(0,2),values.slice(2)]}
    return {id,type,text:values[0]}
  })
  for(const key of doc.share.keys()) check(allowed.has(key))
  return {v:1,blocks}
}

export function createRich(doc){
  check(readRich(doc)===null && !doc.share.get('text')?._start && !doc.share.get('text')?._map.size)
  // Identical initial operation on every replica, even before the first pull.
  const seed=new Y.Doc()
  try{
    seed.clientID=1
    seed.getArray('rich').push([first])
    Y.applyUpdate(doc,Y.encodeStateAsUpdate(seed))
  }finally{seed.destroy()}
  return readRich(doc)
}

export function changeRich(doc,action){
  const state=readRich(doc)
  check(state && action && Object.getPrototypeOf(action)===Object.prototype)
  const keys=Object.keys(action).sort().join()
  if(keys==='add'){
    check(state.blocks.length<blockLimit && typeof action.add==='string' && Object.hasOwn(cells,action.add))
    const id=crypto.randomUUID().replaceAll('-','')
    doc.getArray('rich').push([action.add+':'+id])
  }else{
    const {id,row,column,index,length,value}=action
    const block=state.blocks.find(b=>b.id===id)
    check(block && Number.isSafeInteger(index) && Number.isSafeInteger(length) && index>=0 && length>=0)
    let n=0
    if(block.type==='table'){
      check(keys==='column,id,index,length,row,value' && [0,1].includes(row) && [0,1].includes(column))
      n=row*2+column
    }else if(block.type==='list'){
      check(keys==='id,index,length,row,value' && [0,1,2].includes(row))
      n=row
    }else check(keys==='id,index,length,value')
    text(value)
    const path=address(id,n)
    const before=doc.share.get(path)?.toString()??''
    check(index+length<=before.length && (length || value.length))
    check(before.slice(0,index).isWellFormed() && before.slice(index+length).isWellFormed())
    let size=value.length-length
    for(const [key,source] of doc.share) if(field.test(key)) size+=source.length
    check(size<=limit || value.length<length)
    const source=doc.getText(path)
    doc.transact(()=>{
      if(length) source.delete(index,length)
      if(value) source.insert(index,value)
    })
  }
  return readRich(doc)
}
