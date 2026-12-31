import {unwrapRecovery,recordRecovery} from './recovery.mjs'
import {validateTaskLink} from '../documents/task-link.js'
import {createBoard,validateBoard} from './board.mjs'
import {validateCalendar} from './calendar.mjs'
import {descriptionText,editDescription,mergeDescription} from './task-description.mjs'
import {createProject,addTask,updateTask,commentTask,archiveProject,moveTask} from './tasks.mjs'
import {validatePdfNotes} from '../documents/pdf-annotations.js'
import {readRich,createRich,changeRich,checkRichUpdate} from './rich-y.mjs'
import {signMessage,directoryVerifier,signSnapshot,base64,decode64} from './web-signatures.mjs'
import * as Y from './yjs.mjs'
import {seal,unseal,randomId,sha256} from '../crypto.js'

function check(ok) {
  if (!ok) throw new Error('Message collaboratif invalide')
}
const positive = n => Number.isSafeInteger(n) && n > 0
const label = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v)
function context({org,space,doc,device,epoch,generation,channel,operation,v}) {
  return JSON.stringify(['team',org,space,doc,device,epoch,generation,channel,operation,v])
}

function snapshotContext({org,space,doc,device,epoch,generation,channel,frontier,v}) {
  return JSON.stringify(['team-snapshot',org,space,doc,device,epoch,generation,channel,frontier,v])
}
function sameBytes(a,b) {
  return a.length===b.length && a.every((byte,i)=>byte===b[i])
}

function provenance(name,format,revision,text) {
  check(typeof name==='string' && name.length<=1024 && name.trim() && name.isWellFormed() && !name.includes('\0'))
  check((format==='txt' || format==='md') && typeof revision==='string' && /^[a-f0-9]{64}$/.test(revision))
  check(typeof text==='string' && text.length<=64000 && text.isWellFormed() && !text.includes('\0'))
}

function richOrigin({name,format,revision}) {
  check(format==='rich' && typeof revision==='string' && /^[a-f0-9]{64}$/.test(revision))
  check(typeof name==='string' && name.length<=300 && name.isWellFormed() &&
    !/[\x00-\x1f/\\]/.test(name) && name.toLowerCase().endsWith('.guuu.json'))
  return Object.freeze({name,format,revision})
}

// Existing v3 genesis updates always start with a single Yjs client (byte 1).
// Only imported documents add a canonical, encrypted JSON wrapper (byte 123).
function importedRich(input,preview){
  if(preview===undefined) return richInitial(input)
  check(input && preview && Object.keys(preview).sort().join()==='format,name,revision,rich' &&
    JSON.stringify(input)===JSON.stringify(preview.rich))
  const origin=richOrigin(preview)
  const bytes=richInitial(input)
  try {
    return new TextEncoder().encode(JSON.stringify({update:base64(bytes),...origin}))
  } finally { bytes.fill(0) }
}

// v2 is a complete, standalone initial string. Re-encoding that string with
// the same client ID rejects hidden metadata, dependencies and trailing bytes.
function initialUpdate(text,clientID) {
  const doc=new Y.Doc()
  try {
    if(clientID!==undefined) doc.clientID=clientID
    if(text) doc.getText('text').insert(0,text)
    return Y.encodeStateAsUpdate(doc)
  } finally { doc.destroy() }
}

function richInitial(input){
  const doc=new Y.Doc()
  try{
    createRich(doc,input)
    return Y.encodeStateAsUpdate(doc)
  }finally{doc.destroy()}
}

function validateRichState(doc){
  check(!doc.store.pendingStructs && !doc.store.pendingDs && readRich(doc))
}

function openInitial(bytes) {
  const plain=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
  const {update,name,format,revision}=JSON.parse(plain)
  check(typeof update==='string' && update.length<=260000 &&
    plain===JSON.stringify({update,name,format,revision}))
  const content=decode64(update)
  const {structs,ds}=Y.decodeUpdate(content)
  check(!ds.clients.size && structs.length<=1)
  const [item]=structs
  check(!item || item.content instanceof Y.ContentString)
  const text=item ? item.content.str : ''
  provenance(name,format,revision,text)
  check(sameBytes(content,initialUpdate(text,item?.id.client)))
  return {update:content,origin:Object.freeze({name,format,revision})}
}

function commentText(text) {
  check(typeof text==='string' && text.length<=2000 && text.trim() && text.isWellFormed() && !text.includes('\0'))
}

function anchor(text,index,assoc) {
  return base64(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text,index,assoc)))
}

function relative(encoded,assoc) {
  check(typeof encoded==='string' && encoded.length<=64)
  const bytes=decode64(encoded)
  const position=Y.decodeRelativePosition(bytes)
  const id=position.item
  check(id && position.assoc===assoc && Number.isSafeInteger(id.client) && id.client>=0 &&
    Number.isSafeInteger(id.clock) && id.clock>=0 && sameBytes(Y.encodeRelativePosition(position),bytes))
  return position
}

// Un journal par appareil et document. Par défaut sa durée de vie est celle
// de la session. Un Map réutilisé permet de rejouer les enveloppes au sync.
export function teamClient({org,space,doc,device,epoch=1,generation=1,token,keys,commentKeys,presenceKeys,privateKey,authors,request,role,proof,outbox=new Map(),canReceive=()=>true,onReceive,onVerified,recoveryLimit}) {
  check(onVerified===undefined || typeof onVerified==='function')
  check(recoveryLimit===undefined || (role==='reader' && !privateKey && !token && positive(recoveryLimit) && recoveryLimit<=4096))
  let recovery=null
  const historicalComments=new Map()
  const channel = 'text'
  const trusted = new Map(authors)
  const {verifyMessage,verifySnapshot,clear:clearPublicKeys}=directoryVerifier()
  const ring = new Map(keys)
  const commentRing = commentKeys instanceof Map ? new Map(commentKeys) : new Map()
  const presenceRing = presenceKeys instanceof Map ? new Map(presenceKeys) : new Map()
  const threads = new Map(), commentIds = new Set()
  let commentAfter = 0
  function requireWrite(comments=false) {
    if (role!==undefined && !['editor','admin'].includes(role) && !(comments && role==='commenter'))
      throw Object.assign(Error('Écriture interdite'),{status:403})
  }
  check([org,space,doc,device].every(label) && positive(epoch) && positive(generation) && ring.has(epoch))
  const scope = {org,space,doc,generation,channel}
  let state = new Y.Doc(), after = 0, tail = Promise.resolve()
  // Mirror verified updates instead of serializing the entire document for
  // each keystroke. A failed staging attempt invalidates only the mirror.
  let trial = new Y.Doc()
  let rich=false, pdf=null, project=null
  function preview(doc){
    if(pdf || project) return ''
    return rich ? JSON.stringify(readRich(doc)) : doc.getText(channel).toString()
  }
  function mirror(){
    if(!trial){
      trial=new Y.Doc()
      Y.applyUpdate(trial,Y.encodeStateAsUpdate(state))
    }
    return trial
  }
  function receive(update,isRich,first=false) {
    active()
    if(first && isRich) check(!after && sameBytes(Y.encodeStateAsUpdate(state),Uint8Array.of(0,0)))
    else check(isRich===rich)
    if(isRich){
      try{
        Y.applyUpdate(mirror(),update)
        validateRichState(trial)
      }catch(error){
        trial?.destroy()
        trial=null
        throw error
      }
      rich=true
    }else if(trial) Y.applyUpdate(trial,update)
    Y.applyUpdate(state,update)
  }
  let seen = new Set(), snapshotVerifiedLocally=false, initialization, source=null
  function active() {
    if (!state) throw new Error('Client fermé')
  }
  function serialize(fn) {
    const task = tail.then(() => { active(); return fn() })
    tail = task.catch(() => {})
    return task
  }

  async function decrypt(message,allowJournal=false) {
    check(Object.entries(scope).every(([k,v]) => message[k] === v))
    const journalEntry=allowJournal && ([5,7].includes(message.v) && message.seq===1 ||
      ((message.v===6 && message.seq<=101) || ([8,9,10,11].includes(message.v) && message.seq<=4096)) && message.seq>1 &&
      parseInt(message.operation?.slice(0,8),16)===message.seq-1)
    check((journalEntry || [1,4].includes(message.v) || ([2,3].includes(message.v) && message.seq===1)) && label(message.device) && positive(message.epoch) &&
      message.epoch <= epoch && ring.has(message.epoch) &&
      typeof message.operation === 'string' && /^[a-f0-9]{64}$/.test(message.operation))
    check(typeof message.cipher === 'string' && message.cipher.length <= ([7,8,9,10,11].includes(message.v)?65536:900000))
    check(await verifyMessage(message,trusted.get(message.device)))
    active()
    const bytes = decode64(message.cipher)
    const plainBytes = await unseal(ring.get(message.epoch),bytes,context(message))
    active()
    const provenance=unwrapRecovery(plainBytes,message)
    let update=provenance?.payload ?? plainBytes
    const historical=provenance && {digest:provenance.digest,revision:provenance.revision,author:provenance.author}
    const verified=allowJournal && onVerified && message.v>=3 ? update.slice() : null
    if(journalEntry){
      try{
        check(update.length<=128*1024)
        const plain=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(update)
        const data=JSON.parse(plain)
        check(JSON.stringify(data)===plain)
        return {data,historical,verified}
      }finally{plainBytes.fill(0)}
    }
    if (message.v===2) {
      try { return openInitial(update) } finally { update.fill(0) }
    }
    if(message.v===3 || message.v===4){
      let origin
      if(message.v===3 && update[0]===123){
        try{
          const raw=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(update)
          const item=JSON.parse(raw)
          origin=richOrigin(item)
          check(typeof item.update==='string' && JSON.stringify({update:item.update,...origin})===raw)
          update=decode64(item.update)
        }finally{plainBytes.fill(0)}
      }
      checkRichUpdate(update)
      if(message.v===3){
        const candidate=new Y.Doc()
        try{
          Y.applyUpdate(candidate,update)
          const doc=readRich(candidate)
          check(!origin || doc?.title!==undefined)
          check(doc && sameBytes(update,richInitial(doc.title===undefined ? undefined : {...doc,comments:[]})))
        }finally{candidate.destroy()}
      }
      return {update,origin,rich:true,historical,verified}
    }
    const {structs,ds} = Y.decodeUpdate(update)
    // Insertions et suppressions de texte brut uniquement.
    check((ds.clients.size > 0 || structs.length > 0) && structs.every(item =>
      item.content instanceof Y.ContentString && (item.parent === null || item.parent === channel)))
    return {update}
  }

  function initialize({name,format,revision,text},structured=false,input,preview) {
    const expectedEpoch=epoch
    function guard() {
      active()
      check(epoch===expectedEpoch && !after && !seen.size && !outbox.size && !initialization)
    }
    return serialize(async()=>{
      guard()
      requireWrite()
      check(sameBytes(Y.encodeStateAsUpdate(state),new Uint8Array([0,0])))
      if(!structured) provenance(name,format,revision,text)
      const body={...scope,device,epoch,operation:randomId(),v:structured?3:2}
      const bytes=structured ? importedRich(input,preview) : new TextEncoder().encode(
        JSON.stringify({update:base64(initialUpdate(text)),name,format,revision}))
      try {
        body.cipher=base64(await seal(ring.get(epoch),bytes,context(body)))
      } finally { bytes.fill(0) }
      guard()
      check(body.cipher.length<=900000)
      body.signature=await signMessage(body,privateKey)
      guard()
      check(await verifyMessage(body,trusted.get(device)))
      guard()
      // Reuse the same operation and signature on an ambiguous network failure.
      // Never put this envelope in the ordinary editable append queue.
      let result
      try {
        result=await request('initialize',token,{...body})
      } catch(error) {
        guard()
        if(error?.name==='AbortError' || (error?.status && error.status<500)) throw error
        result=await request('initialize',token,{...body})
      }
      guard()
      check(result.seq===1)
      initialization=body.signature
      return result.seq
    })
  }

  function replace(index,length,value,action) {
    return serialize(async () => {
      requireWrite()
      check(!pdf && !project && !initialization && rich===(action!==undefined))
      if(!rich){
        const text = state.getText(channel)
        check(Number.isSafeInteger(index) && index >= 0 && index <= text.length &&
          Number.isSafeInteger(length) && length >= 0 && index+length <= text.length &&
          typeof value === 'string' && (length > 0 || value.length > 0) && value.isWellFormed() &&
          new TextEncoder().encode(value).length <= 640*1024)
        check(!(index && index < text.length && /[\uDC00-\uDFFF]/.test(text.toString()[index])))
        check(!(index+length < text.length && /[\uDC00-\uDFFF]/.test(text.toString()[index+length])))
      }
      const message = {...scope,device,epoch,operation:randomId(),v:rich?4:1}
      // Préparer sur une copie pour ne pas afficher une opération dont
      // le chiffrement ou la mise en file aurait échoué.
      try {
        mirror()
        let update
        const collect = bytes => { update = bytes }
        trial.on('update',collect)
        try {
          trial.transact(()=>{
            if(rich) return changeRich(trial,action)
            if (length) trial.getText(channel).delete(index,length)
            if (value) trial.getText(channel).insert(index,value)
          })
        } finally { trial.off('update',collect) }
        if(rich){
          checkRichUpdate(update)
          validateRichState(trial)
        }
        const cipher = await seal(ring.get(message.epoch),update,context(message))
        active()
        check(cipher.length <= 675000)
        message.cipher = base64(cipher)
        message.signature = await signMessage(message,privateKey)
        active()
        check(await verifyMessage(message,trusted.get(device)))
        active()
        Object.freeze(message)
        if (outbox.browser===true) {
          await outbox.set(message.operation,message,preview(trial))
          active()
        } else outbox.set(message.operation,message)
        Y.applyUpdate(state,update)
      } catch (error) {
        trial?.destroy()
        trial = null
        throw error
      }
    })
  }

  function nextPdf(data,v,author){
    let next
    if(v===5){
      check(!pdf && !project && !after && !rich && !outbox.size &&
        sameBytes(Y.encodeStateAsUpdate(state),Uint8Array.of(0,0)))
      check(data && Object.keys(data).sort().join() === 'hash,pages')
      next={hash:data.hash,pages:data.pages,notes:[],authors:[]}
    }else{
      check(v===6 && pdf && after===pdf.notes.length+1)
      next={...pdf,notes:[...pdf.notes,data],authors:[...pdf.authors,author]}
    }
    validatePdfNotes(next)
    return next
  }

  const descriptions=new Map(), localEdits=new Map()
  function description(id){
    active()
    check(project?.tasks.some(task=>task.id===id))
    const state=descriptions.get(id) ?? null
    return {text:descriptionText(state,id),state:state?.slice() ?? null}
  }

  function saveDescription(id,baseState,nextText){
    const expected=epoch
    const base=baseState instanceof Uint8Array ? new Uint8Array(baseState) : baseState
    return serialize(async()=>{
      requireWrite()
      writableProject()
      check(project?.tasks.some(task=>task.id===id) && (base===null || base instanceof Uint8Array))
      check(typeof nextText==='string')
      check(epoch===expected && canReceive())
      const last=localEdits.get(id)
      const sameBase=last && (last.base===base || (base && last.base && sameBytes(base,last.base)))
      let from=base
      if(last?.uncertain && !last.seq){
        // An interrupted request may already have committed. Read its signed
        // frontier before deriving a different edit from the same old base.
        await pull()
        active()
        check(epoch===expected && canReceive())
        if(!last.seq && after===last.frontier){
          // Finish the pending update first. CAS lets only one copy win.
          await publishJournal(8,last.data,last)
        }
      }
      if(sameBase){
        if(last.text===nextText && last.seq) return last.seq
        from=last.seq ? last.result : last.from
        if(last.text===nextText) return publishJournal(8,last.data,last)
      }
      if(descriptionText(from,id)===nextText) return after
      const update=editDescription(from,id,nextText)
      const result=mergeDescription(from,id,update)
      const data={id,description:base64(update)}
      const edit={base,from,text:nextText,result,data}
      return publishJournal(8,data,edit)
    })
  }

  let calendar={revision:0,events:[]}
  function nextCalendar(data){
    check(Number.isSafeInteger(data.revision) && data.revision>=0)
    if(data.revision!==calendar.revision)
      throw Object.assign(Error('L’agenda a changé. Vérifiez les événements avant de publier.'),
        {status:409,code:'CALENDAR_CONFLICT'})
    check(new TextEncoder().encode(JSON.stringify(data)).length<=45000)
    const events=validateCalendar(data.calendar)
    check(new TextEncoder().encode(JSON.stringify({calendar:events,revision:data.revision})).length<=45000)
    const key=event=>JSON.stringify([event.uid,event.recurrenceId??null])
    const identities=new Set(events.map(key))
    if(!calendar.events.every(event=>identities.has(key(event))))
      throw Error('La publication retirerait un événement ou une exception de l’agenda.')
    return {revision:calendar.revision+1,events}
  }

  let board=createBoard()
  const taskLinks=new Map()
  let linkBytes=0
  function taskLink(id){
    active()
    return structuredClone(taskLinks.get(id) ?? null)
  }
  const taskAuthors=new Map()
  let authorBytes=0
  const sizeOf=value=>new TextEncoder().encode(JSON.stringify(value)).length
  function taskComments(id){
    active()
    const task=project?.tasks.find(item=>item.id===id)
    check(task)
    const authors=taskAuthors.get(id) ?? []
    check(task.comments.length===authors.length)
    return task.comments.map((text,i)=>({author:authors[i],text}))
  }
  function writableProject(){
    if(project?.archived)
      throw Object.assign(Error('Projet archivé. Désarchivez-le avant toute modification.'),
        {status:409,code:'PROJECT_ARCHIVED'})
  }
  function boundedProject(next,extra=0){
    check(sizeOf(next)+authorBytes+linkBytes+extra<=2*1024*1024)
    return next
  }

  function nextProject(data,v,apply=false,author=device){
    check(data && Object.getPrototypeOf(data)===Object.prototype)
    const fields=Object.keys(data).sort().join()
    if(v===7){
      check(!project && !pdf && !rich && !after && !outbox.size &&
        sameBytes(Y.encodeStateAsUpdate(state),Uint8Array.of(0,0)))
      check(fields==='title' && typeof data.title==='string' && !/[\r\n]/.test(data.title))
      return createProject(data.title)
    }
    check([8,9,10,11].includes(v) && project && after<4096)
    if(v!==11) writableProject()
    if(v===10 || v===11){
      check(fields==='archived,revision' && data.archived===(v===10) && positive(data.revision))
      if(project.revision!==data.revision || project.archived===data.archived)
        throw Object.assign(Error('Le projet a changé. Vérifiez sa version.'),{status:409,code:'PROJECT_CONFLICT'})
      const next={...project}
      archiveProject(next,data.revision,data.archived,'admin')
      // Reserve enough space for the longer false literal and a revision carry.
      if(data.archived){
        check(after<4095)
        boundedProject({...next,archived:false,revision:next.revision+1})
      }
      return boundedProject(next)
    }
    if(v===9){
      check(fields==='id,text' && typeof data.text==='string' && data.text.trim() && label(author))
      const task=project.tasks.find(item=>item.id===data.id)
      check(task)
      const next={...project}
      commentTask(next,task.id,task.revision,data.text,'commenter')
      // Author references are derived from verified signatures, never the payload.
      const prior=taskAuthors.get(task.id)
      const extra=sizeOf(author)+1+(prior ? 0 : sizeOf(task.id)+5)
      boundedProject(next,extra)
      if(apply){
        taskAuthors.set(task.id,[...(prior??[]),author])
        authorBytes+=extra
      }
      return next
    }
    if(fields==='board,revision' || fields==='before,id,revision,status'){
      check(positive(data.revision))
      if(data.revision!==project.revision)
        throw Object.assign(Error('Le projet a changé. Vérifiez le tableau.'),{status:409,code:'PROJECT_CONFLICT'})
      const next={...project}
      if(fields==='board,revision'){
        const validated=validateBoard(data.board,project)
        next.revision++
        boundedProject(next)
        if(apply) board=validated
      }else{
        const task=project.tasks.find(item=>item.id===data.id)
        check(task && (data.before===null || typeof data.before==='string'))
        moveTask(next,task.id,task.revision,data.status,data.before,'editor')
        boundedProject(next)
      }
      return next
    }
    if(fields==='calendar,revision'){
      const next=nextCalendar(data)
      if(apply) calendar=next
      return project
    }
    check(typeof data.id==='string' && /^[a-f0-9]{32}$/.test(data.id))
    if(fields==='id,link,revision'){
      const task=project.tasks.find(item=>item.id===data.id)
      check(task && !task.archived && positive(data.revision))
      if(task.revision!==data.revision)
        throw Object.assign(Error('Cette tâche a changé. Vérifiez la nouvelle version.'),{code:'TASK_CONFLICT',status:409})
      let link=null
      if(data.link!==null){
        if(/^d_[a-f0-9]{32}$/.test(org)){
          check(data.link && Object.keys(data.link).sort().join(',')==='digest,domain' &&
            data.link.domain==='local-file-sha256-v1' && typeof data.link.digest==='string' &&
            /^[a-f0-9]{64}$/.test(data.link.digest))
          link={domain:data.link.domain,digest:data.link.digest}
        }else link=validateTaskLink(data.link)
      }
      const previous=taskLinks.get(task.id)
      const cost=value=>value ? sizeOf([task.id,value])+1 : 0
      const extra=cost(link)-cost(previous)
      // Keep references separate from task fields. Commit the task revision
      // through the same path as a normal edit, without changing its status.
      const next={...project}
      updateTask(next,task.id,task.revision,{status:task.status})
      boundedProject(next,extra)
      if(apply){
        if(link) taskLinks.set(task.id,link)
        else taskLinks.delete(task.id)
        linkBytes+=extra
      }
      return next
    }
    if(fields==='description,id'){
      const {id,description}=data
      check(project.tasks.some(task=>task.id===id) && typeof description==='string')
      const merged=mergeDescription(descriptions.get(id) ?? null,id,decode64(description))
      if(apply) descriptions.set(id,merged)
      return project
    }
    check(fields==='id,input' || fields==='id,patch,revision')
    const adding=fields==='id,input'
    const values=adding ? data.input : data.patch
    check(values && Object.getPrototypeOf(values)===Object.prototype)
    for(const [key,value] of Object.entries(values)){
      if(key==='parent' || key==='depends') continue
      check(['title','assignee','priority','status','due','order'].includes(key))
      check(key==='order' ? Number.isSafeInteger(value) : typeof value==='string' && !/[\r\n]/.test(value))
    }
    // The task model commits by replacing its task array and revision only.
    const next={...project}
    if(adding) addTask(next,values,'editor',data.id)
    else{
      check(positive(data.revision))
      if(project.tasks.find(t=>t.id===data.id)?.revision!==data.revision)
        throw Object.assign(Error('Cette tâche a changé. Vérifiez la nouvelle version.'),{code:'TASK_CONFLICT',status:409})
      updateTask(next,data.id,data.revision,values)
    }
    return boundedProject(next)
  }

  function publishJournal(v,input,edit){
    const expected=epoch
    const data=structuredClone(input)
    const observed=after
    function guard(){
      active()
      check(epoch===expected && !outbox.size && !initialization && canReceive())
    }
    async function send(){
      guard()
      requireWrite(v===9)
      if((v===10 || v===11) && role!=='admin')
        throw Object.assign(Error('Administration requise.'),{status:403})
      check(role==='admin' || role==='editor' || (v===9 && role==='commenter'))
      const initial=v===5 || v===7
      const route=initial?'initialize':'append'
      const maxConflicts=4
      for(let attempt=0;attempt<=maxConflicts;attempt++){
        // Calendar and description changes advance the journal only.
        // Never repeat an administrative decision on a newer frontier.
        if((v===10 || v===11) && after!==observed)
          throw Object.assign(Error('Le projet a changé. Vérifiez sa version.'),{status:409,code:'PROJECT_CONFLICT'})
        if(v>=7) nextProject(data,v)
        else nextPdf(data,v,device)
        const frontier=after
        const operation=initial ? randomId() : frontier.toString(16).padStart(8,'0')+randomId().slice(8)
        const body={...scope,device,epoch,operation,v}
        const bytes=new TextEncoder().encode(JSON.stringify(data))
        try{body.cipher=base64(await seal(ring.get(epoch),bytes,context(body)))}
        finally{bytes.fill(0)}
        guard()
        if(v>=7) check(body.cipher.length<=65536)
        body.signature=await signMessage(body,privateKey)
        guard()
        check(await verifyMessage(body,trusted.get(device)))
        guard()
        const id=JSON.stringify([epoch,device,operation])
        if(edit){
          edit.uncertain=true
          edit.frontier=frontier
          localEdits.set(data.id,edit)
        }
        let result,failure
        // A lost response never authorizes a fresh operation ID. Only a
        // definitive stale frontier can cause a newly validated append.
        for(let retry=0;retry<2;retry++){
          try{
            result=await request(route,token,{...body})
            failure=null
            break
          }catch(error){
            guard()
            if(edit && error.status>=400 && error.status<500) edit.uncertain=false
            if(error.name==='AbortError' || (error.status<500 && error.status!==409)) throw error
            failure=error
            if(error.status===409) break
          }
        }
        guard()
        if(!failure) check(result.seq===frontier+1)
        await pull()
        guard()
        if(edit?.seq) return edit.seq
        if(seen.has(id)) return frontier+1
        if(failure?.status===409 && v>=8 && after>frontier && attempt===maxConflicts)
          nextProject(data,v)
        if(!failure || failure.status!==409 || initial || attempt===maxConflicts || after<=frontier)
          throw failure ?? Error('Publication non confirmée.')
      }
    }
    return edit ? send() : serialize(send)
  }

  function applyVerified({message,id,decoded}){
    const {update,origin,rich:isRich=false,data,historical,verified}=decoded
    const author=historical?.author ?? message.device
    if([7,8,9,10,11].includes(message.v)){
      try{
        project=nextProject(data,message.v,true,author)
        const edit=localEdits.get(data.id)
        if(edit && message.device===device && data.description===edit.data.description)
          edit.seq=message.seq
      }
      catch(error){
        if(message.v>=8 && project) error.code='BAD_PROJECT_SUFFIX'
        throw error
      }
    }else if(message.v===5 || message.v===6){
      try{pdf=nextPdf(data,message.v,author)}
      catch(error){
        if(message.v===6 && pdf) error.code='BAD_PDF_SUFFIX'
        throw error
      }
    }else{
      check(!pdf && !project)
      receive(update,isRich,message.v===3)
    }
    if(origin) source=origin
    initialization=undefined
    seen.add(id)
    after++
    if(historical && message.v===9)
      historicalComments.set(data.id,(historicalComments.get(data.id)??0)+1)
    if(verified) onVerified({v:message.v,bytes:verified,author})
  }

  async function pull(){
    // Stage the entire prefix before publication, including across pages.
    // A truncated response must never make a partial reconstruction editable.
    let prefix=null,cursor=after,stagedBytes=0
    const staged=[],pending=new Set()
    for (;;) {
      const {messages,more} = await request('pull',token,{...scope,device,epoch,after:cursor})
      active()
      check(Array.isArray(messages) && messages.length <= 128)
      if(initialization) check(messages[0]?.signature===initialization)
      for (const entry of messages) {
        const message = {...entry}
        const id = JSON.stringify([message.epoch,message.device,message.operation])
        check(message.seq===++cursor && !seen.has(id) && !pending.has(id))
        const decoded=await decrypt(message,true)
        active()
        if (!canReceive()) return
        if(decoded.historical){
          check(!after && !recovery && !initialization)
          prefix=recordRecovery(prefix,decoded.historical)
          stagedBytes+=message.cipher.length
          check(stagedBytes<=32*1024*1024)
          pending.add(id)
          staged.push({message,id,decoded})
          const boundary=Math.min(prefix.revision,recoveryLimit??Infinity)
          if(cursor<boundary) continue
          check(cursor===boundary)
          try{
            for(const record of staged) applyVerified(record)
            recovery=prefix
          }catch(error){
            close()
            throw error
          }
          staged.length=0
          pending.clear()
        }else{
          check(!staged.length)
          applyVerified({message,id,decoded})
        }
        onReceive?.(preview(state))
      }
      if (messages.length < 128 && more !== true) break
      check(messages.length > 0)
    }
    check(!staged.length)
  }

  function sync() {
    return serialize(async () => {
      if(outbox.size && !after && [...outbox].some(([,message])=>message.v===4)){
        await pull()
        active()
        if(!canReceive()) return
      }else if (outbox.browser===true && outbox.size) {
        // Revalidate current access before sending any queued ciphertext. This
        // request only gates replay. The normal pull consumes verified messages.
        const {messages}=await request('pull',token,{...scope,device,epoch,after})
        active()
        check(Array.isArray(messages) && messages.length<=128)
        if (!canReceive()) return
      }
      for (const [id,queued] of outbox) {
        const message = {...queued}
        check([1,4].includes(message.v) && id === message.operation && message.device === device)
        const {update,rich:isRich=false} = await decrypt(message)
        active()
        if (outbox.browser===true && !canReceive()) return
        receive(update,isRich)
        if (message.epoch !== epoch) throw new Error('Opération en attente d’une ancienne époque')
        const result = await request('append',token,{...message})
        active()
        check(positive(result.seq))
        if (outbox.browser===true) {
          await outbox.delete(id)
          active()
        } else outbox.delete(id)
      }
      await pull()
    })
  }

  // Comments have an independent signed stream. Only relative character IDs
  // enter the encrypted body. Author identity comes from the verified envelope.
  const commentScope={...scope,channel:'comment'}
  function commentKey(version) {
    const key=commentRing.get(version)
    check(key?.algorithm?.name==='AES-GCM' && key!==ring.get(version))
    return key
  }

  function commentGuard(expected) {
    active()
    check(epoch===expected)
  }

  async function readComments(expected) {
    for (;;) {
      commentGuard(expected)
      const {messages,more}=await request('pull',token,{...commentScope,device,epoch,after:commentAfter})
      commentGuard(expected)
      check(Array.isArray(messages) && messages.length<=128)
      for(const entry of messages) {
        const body={...entry}
        const {operation:id,device:author}=body
        check(Object.entries(commentScope).every(([k,v])=>body[k]===v))
        check(body.seq===commentAfter+1 && body.v===1 && label(author) &&
          positive(body.epoch) && body.epoch<=expected &&
          typeof id==='string' && /^[a-f0-9]{64}$/.test(id) && !commentIds.has(id))
        check(typeof body.cipher==='string' && body.cipher.length<=18000)
        check(await verifyMessage(body,trusted.get(author)))
        commentGuard(expected)
        const bytes=await unseal(commentKey(body.epoch),decode64(body.cipher),context(body))
        try {
          commentGuard(expected)
          const plain=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
          const {parent,start,end,text}=JSON.parse(plain)
          commentText(text)
          if(parent===null) {
            check(plain===JSON.stringify({parent,start,end,text}))
            threads.set(id,{id,device:author,text,start:relative(start,0),end:relative(end,-1),replies:[]})
          } else {
            check(plain===JSON.stringify({parent,text}) && threads.has(parent))
            threads.get(parent).replies.push({device:author,text})
          }
          commentIds.add(id)
          commentAfter++
        } finally { bytes.fill(0) }
      }
      if(messages.length<128 && more!==true) return
      check(messages.length>0)
    }
  }

  function syncComments() {
    const expected=epoch
    return serialize(()=>rich || pdf || project ? [] : readComments(expected))
  }

  function sendComment(parent,start,end,text) {
    const expected=epoch
    return serialize(async()=>{
      commentGuard(expected)
      check(!rich && !pdf && !project)
      requireWrite(true)
      commentText(text)
      let payload
      if(parent===null) {
        const source=state.getText(channel)
        check(!outbox.size && Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
          start>=0 && start<end && end<=source.length)
        check(source.toString().slice(start,end).isWellFormed())
        payload={parent,start:anchor(source,start,0),end:anchor(source,end,-1),text}
      } else {
        check(threads.has(parent))
        payload={parent,text}
      }
      const body={...commentScope,device,epoch,operation:randomId(),v:1}
      const bytes=new TextEncoder().encode(JSON.stringify(payload))
      try {
        body.cipher=base64(await seal(commentKey(expected),bytes,context(body)))
      } finally { bytes.fill(0) }
      commentGuard(expected)
      body.signature=await signMessage(body,privateKey)
      commentGuard(expected)
      check(await verifyMessage(body,trusted.get(device)))
      commentGuard(expected)
      const result=await request('append',token,{...body})
      commentGuard(expected)
      check(positive(result.seq))
      await readComments(expected)
      commentGuard(expected)
      check(commentIds.has(body.operation))
      return body.operation
    })
  }

  function comments() {
    active()
    if(rich || pdf || project) return []
    const source=state.getText(channel)
    return [...threads.values()].map(({id,device,text,start,end,replies})=>{
      const a=Y.createAbsolutePositionFromRelativePosition(start,state)
      const b=Y.createAbsolutePositionFromRelativePosition(end,state)
      // Replacement text must not inherit a thread after both original
      // boundary characters were deleted, even if indices still span text.
      const detached=a?.type!==source || b?.type!==source || a.index>=b.index ||
        (Y.getItem(state.store,start.item).deleted && Y.getItem(state.store,end.item).deleted)
      return {id,device,text,detached,start:detached?null:a.index,end:detached?null:b.index,
        replies:replies.map(reply=>({...reply}))}
    })
  }

  // Ephemeral signed positions use neither the text queue nor its sequence.
  const presenceScope={...scope,channel:'presence'}
  let lastTime=0
  function selection(start,end) {
    if(start===null && end===null) return null
    const source=state.getText(channel)
    check(Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
      start>=0 && start<=end && end<=source.length)
    const value=source.toString()
    check(!/[\uDC00-\uDFFF]/.test(value.charAt(start)) && !/[\uDC00-\uDFFF]/.test(value.charAt(end)))
    if(!source.length) return null
    if(start===end){
      const assoc=start===source.length ? -1 : 0
      return [anchor(source,start,assoc),assoc]
    }
    return [anchor(source,start,0),anchor(source,end,-1)]
  }

  function resolveSelection(pair) {
    const missing={start:null,end:null}
    if(pair===null) return missing
    check(Array.isArray(pair) && pair.length===2)
    const cursor=pair[1]===0 || pair[1]===-1
    const first=relative(pair[0],cursor?pair[1]:0)
    const last=cursor?first:relative(pair[1],-1)
    const a=Y.createAbsolutePositionFromRelativePosition(first,state)
    const b=Y.createAbsolutePositionFromRelativePosition(last,state)
    const source=state.getText(channel)
    if(a?.type!==source || b?.type!==source || (!cursor && a.index>=b.index) ||
       (Y.getItem(state.store,first.item).deleted && Y.getItem(state.store,last.item).deleted)) return missing
    return {start:a.index,end:b.index}
  }

  async function exchangePresence(start,end,leave=false) {
    active()
    check(!pdf && !project)
    const expected=epoch
    const key=presenceRing.get(epoch)
    check(key?.algorithm?.name==='AES-GCM' && key!==ring.get(epoch) && key!==commentRing.get(epoch))
    const pair=leave?null:selection(start,end)
    for(let attempt=0;Date.now()<=lastTime;attempt++){
      check(attempt<10)
      await new Promise(resolve=>setTimeout(resolve,1))
      commentGuard(expected)
    }
    lastTime=Date.now()
    const body={...presenceScope,device,epoch,operation:String(lastTime),v:1}
    check(/^\d{13}$/.test(body.operation))
    body.cipher=leave?'leave':base64(await seal(key,new TextEncoder().encode(JSON.stringify(pair)),context(body)))
    commentGuard(expected)
    body.signature=await signMessage(body,privateKey)
    commentGuard(expected)
    check(await verifyMessage(body,trusted.get(device)))
    commentGuard(expected)
    const {messages}=await request('presence',token,{...body})
    commentGuard(expected)
    if(leave) return []
    check(Array.isArray(messages) && messages.length<=127 && messages.length<=trusted.size)
    const peers=new Map()
    for(const entry of messages){
      const remote={...entry}
      check(Object.keys(remote).length===11 && Object.entries(presenceScope).every(([k,v])=>remote[k]===v))
      check(remote.epoch===expected && remote.v===1 && remote.device!==device &&
        trusted.has(remote.device) && !peers.has(remote.device))
      check(typeof remote.operation==='string' && /^\d{13}$/.test(remote.operation) &&
        Number(remote.operation)<=Date.now())
      check(typeof remote.cipher==='string' && remote.cipher.length<=512)
      check(await verifyMessage(remote,trusted.get(remote.device)))
      commentGuard(expected)
      const expires=Number(remote.operation)+6000
      if(expires<=Date.now()) continue
      const bytes=await unseal(key,decode64(remote.cipher),context(remote))
      commentGuard(expected)
      peers.set(remote.device,{expires,pair:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))})
    }
    return [...peers].filter(([,p])=>p.expires>Date.now()).map(([device,{expires,pair}])=>
      ({device,expires,...resolveSelection(pair)}))
  }

  function snapshotGuard(expectedEpoch) {
    active()
    check(!pdf && !project && epoch===expectedEpoch && !outbox.size && !initialization && canReceive())
  }

  // A cache miss requires rebuilding the entire signed journal prefix and
  // comparing its canonical state before applying the snapshot to Yjs.
  async function verifyPrefix(frontier,expected,guard) {
    const replay = new Y.Doc(), identities = new Set()
    let cursor = 0, source=null, structured=false, prefix=null
    try {
      while (cursor<frontier) {
        guard()
        const {messages}=await request('pull',token,{...scope,device,epoch,after:cursor})
        guard()
        check(Array.isArray(messages) && messages.length>0 && messages.length<=128)
        for (const entry of messages) {
          if (cursor===frontier) break
          const message={...entry}
          const id=JSON.stringify([message.epoch,message.device,message.operation])
          check(message.seq===cursor+1 && !identities.has(id))
          const {update,origin,rich:isRich=false,historical}=await decrypt(message)
          if(historical) check(cursor===0 || prefix)
          prefix=recordRecovery(prefix,historical)
          if(!cursor) structured=message.v===3 && isRich
          check(structured===isRich)
          if(origin) source=origin
          guard()
          Y.applyUpdate(replay,update)
          if(structured) validateRichState(replay)
          identities.add(id)
          cursor++
        }
      }
      check(!replay.store.pendingStructs && !replay.store.pendingDs)
      check(sameBytes(Y.encodeStateAsUpdate(replay),expected))
      check(!prefix || prefix.authors.length===prefix.revision)
      return {identities,source,recovery:prefix}
    } finally { replay.destroy() }
  }

  // The cache authenticates entries against this exact binding. It is never
  // an authorization source or a replacement for snapshot signature checks.
  async function proofBinding(body,guard) {
    if(!proof || !['admin','editor','reader','commenter'].includes(role)) return null
    const directory=[...trusted].sort(([a],[b])=>a<b?-1:a>b?1:0)
    if(!directory.every(([id,pem])=>label(id) && typeof pem==='string')) return null
    const fields=['org','space','doc','device','epoch','generation','frontier','channel','v','cipher','signature']
    const digest=await sha256(JSON.stringify(fields.map(field=>body[field])))
    guard()
    // Bump with the pinned dependency or any change to the prefix verifier.
    return JSON.stringify(['GUUU-team-proof-v5','13.6.33',org,space,doc,generation,epoch,
      channel,device,role,directory,digest])
  }

  async function cachedPrefix(binding,frontier,guard) {
    if(!binding) return null
    guard()
    try {
      const entries=await proof.read(binding)
      guard()
      if(!Array.isArray(entries) || entries.length<frontier || entries.length>frontier+18) return null
      let source=null
      if(entries.length>frontier) {
        const cipher=entries.slice(frontier).map((chunk,i)=>{
          check(typeof chunk==='string' && chunk.length<=512 && chunk.startsWith(i+':'))
          return chunk.slice(chunk.indexOf(':')+1)
        }).join('')
        const bytes=await unseal(ring.get(epoch),decode64(cipher),binding)
        try {
          guard()
          const {name,format,revision}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
          if(format==='rich') richOrigin({name,format,revision})
          else provenance(name,format,revision,'')
          source=Object.freeze({name,format,revision})
        } finally { bytes.fill(0) }
      }
      const identities=new Set()
      for(const id of entries.slice(0,frontier)) {
        check(typeof id==='string' && id.length<=256 && !identities.has(id))
        const [version,author,operation]=JSON.parse(id)
        check(positive(version) && version<=epoch && ring.has(version) &&
          label(author) && trusted.has(author) &&
          typeof operation==='string' && /^[a-f0-9]{64}$/.test(operation) &&
          JSON.stringify([version,author,operation])===id)
        identities.add(id)
      }
      check(identities.size===frontier)
      return {identities,source}
    } catch {
      guard()
      return null
    }
  }

  async function remember(binding,{identities,source},guard) {
    if(!binding) return
    guard()
    try {
      const entries=[...identities]
      if(source) {
        // Keep each proof record within the browser cache's 512-character limit.
        const bytes=new TextEncoder().encode(JSON.stringify(source))
        try {
          const cipher=base64(await seal(ring.get(epoch),bytes,binding))
          guard()
          for(let i=0;i<cipher.length;i+=500) entries.push(i/500+':'+cipher.slice(i,i+500))
        } finally { bytes.fill(0) }
      }
      await proof.write(binding,entries)
    }
    catch { /* Quota or cache failures never invalidate a verified replay. */ }
    guard()
  }

  function saveSnapshot() {
    const expectedEpoch=epoch
    const guard=()=>snapshotGuard(expectedEpoch)
    return serialize(async()=>{
      guard()
      requireWrite()
      check(positive(after))
      check(!state.store.pendingStructs && !state.store.pendingDs)
      const body={...scope,device,epoch,frontier:after,v:1}
      const bytes=Y.encodeStateAsUpdate(state)
      try {
        check(bytes.length+29<=675000)
        const prefix=await verifyPrefix(after,bytes,guard)
        guard()
        body.cipher=base64(await seal(ring.get(epoch),bytes,snapshotContext(body)))
        guard()
        body.signature=await signSnapshot(body,privateKey)
        guard()
        check(await verifySnapshot(body,trusted.get(device)))
        guard()
        const result=await request('snapshot',token,{...body})
        guard()
        check(result.frontier===after)
        const binding=await proofBinding(body,guard)
        if(!prefix.recovery) await remember(binding,prefix,guard)
        guard()
        return after
      } finally { bytes.fill(0) }
    })
  }

  function restoreSnapshot() {
    const expectedEpoch=epoch
    const guard=()=>snapshotGuard(expectedEpoch)
    return serialize(async()=>{
      guard()
      check(after===0 && !seen.size && sameBytes(Y.encodeStateAsUpdate(state),new Uint8Array([0,0])))
      const {snapshot}=await request('latest',token,{...scope,device,epoch})
      guard()
      if (snapshot===null) return 0
      const body={...snapshot}
      check(Object.keys(body).length===11)
      check(Object.entries(scope).every(([k,v])=>body[k]===v))
      check(body.v===1 && label(body.device) && body.epoch===epoch && positive(body.frontier))
      check(typeof body.cipher==='string' && body.cipher.length<=900000)
      check(await verifySnapshot(body,trusted.get(body.device)))
      guard()
      const bytes=await unseal(ring.get(epoch),decode64(body.cipher),snapshotContext(body))
      let candidate,mirror
      try {
        guard()
        const binding=await proofBinding(body,guard)
        const cached=await cachedPrefix(binding,body.frontier,guard)
        guard()
        const prefix=cached ?? await verifyPrefix(body.frontier,bytes,guard)
        guard()
        candidate=new Y.Doc()
        mirror=new Y.Doc()
        Y.applyUpdate(candidate,bytes)
        Y.applyUpdate(mirror,bytes)
        check(!candidate.store.pendingStructs && !candidate.store.pendingDs)
        check(sameBytes(Y.encodeStateAsUpdate(candidate),bytes))
        const structured=!!readRich(candidate)
        if(prefix.source) check(structured===(prefix.source.format==='rich'))
        if(structured) validateRichState(candidate)
        if(!cached && !prefix.recovery) await remember(binding,prefix,guard)
        guard()
        snapshotVerifiedLocally=!!cached
        state.destroy()
        trial?.destroy()
        rich=structured
        state=candidate
        trial=mirror
        candidate=mirror=null
        recovery=prefix.recovery??null
        source=prefix.source
        seen=prefix.identities
        after=body.frontier
        return after
      } finally {
        candidate?.destroy()
        mirror?.destroy()
        bytes.fill(0)
      }
    })
  }

  function close() {
    state?.destroy()
    trial?.destroy()
    trial = null
    state = token = null
    recovery=null
    historicalComments.clear()
    taskLinks.clear()
    taskAuthors.clear()
    descriptions.clear()
    localEdits.clear()
    board = calendar = project = pdf = null
    source = privateKey = proof = null
    snapshotVerifiedLocally=false
    trusted.clear()
    clearPublicKeys()
    ring.clear()
    commentRing.clear()
    presenceRing.clear()
    threads.clear()
    commentIds.clear()
    seen.clear()
  }

  return {
    get recovery(){active();return structuredClone(recovery)},
    recoveredComments(id){active();return historicalComments.get(id)??0},
    taskLink,
    setTaskLink:(id,revision,link)=>publishJournal(8,{id,revision,link}),
    taskComments,
    commentTask:(id,text)=>publishJournal(9,{id,text}),
    archiveProject:(revision,archived)=>publishJournal(archived?10:11,{revision,archived}),
    initializeProject:title=>publishJournal(7,{title}),
    addTask:input=>publishJournal(8,{id:randomId().slice(0,32),input}),
    updateTask:(id,revision,patch)=>publishJournal(8,{id,revision,patch}),
    description,saveDescription,
    get calendar(){active();return project && structuredClone(calendar)},
    saveCalendar:(revision,events)=>publishJournal(8,{calendar:events,revision}),
    get board(){active();return project && structuredClone(board)},
    saveBoard:(revision,board)=>publishJournal(8,{revision,board}),
    moveTask:(revision,id,status,before=null)=>publishJournal(8,{revision,id,status,before}),
    get project(){active();return project && structuredClone(project)},
    initializePdf:data=>publishJournal(5,data),
    addPdfNote:note=>publishJournal(6,note),
    get pdf(){active();return pdf && structuredClone(pdf)},
    initializeRich:(input,preview)=>initialize({format:'rich'},true,input,preview),
    editRich:action=>replace(null,null,null,action),
    get rich(){active();return rich ? readRich(state) : null},
    insert:(index,value) => replace(index,0,value),replace:(i,n,v)=>replace(i,n,v),sync,initialize:input=>initialize(input),saveSnapshot,restoreSnapshot,
    presence:(start=null,end=null)=>exchangePresence(start,end),
    leave:()=>exchangePresence(null,null,true),
    comment:(start,end,text)=>sendComment(null,start,end,text),
    reply:(id,text)=>sendComment(id,null,null,text),syncComments,
    get comments() { return comments() },
    get source() { return source },
    get snapshotVerifiedLocally() { return snapshotVerifiedLocally },
    get text() { active(); return preview(state) },
    get pending() { return outbox.size },
    get after() { return after },
    setEpoch(next,key,commentKey,presenceKey) {
      active()
      check(positive(next) && next > epoch && key?.algorithm?.name === 'AES-GCM')
      if (commentKey!==undefined) {
        check(commentKey?.algorithm?.name==='AES-GCM' && key!==commentKey)
        commentRing.set(next,commentKey)
      }
      if(presenceKey!==undefined) presenceRing.set(next,presenceKey)
      ring.set(next,key)
      epoch = next
      snapshotVerifiedLocally=false
    },
    close
  }
}
