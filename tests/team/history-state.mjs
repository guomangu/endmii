// Projection of an already authenticated replay. Never serialize the client,
// its transport, its outbox or the binary states returned with descriptions.
import {stringifyProject} from '../../portable/team/tasks.mjs'
import {validateBoard} from '../../portable/team/board.mjs'
import {validateCalendar} from '../../portable/team/calendar.mjs'
import {validateTaskLink} from '../../portable/documents/task-link.js'
import {validatePdfNotes} from '../../portable/documents/pdf-annotations.js'

function check(ok){
  if(!ok) throw Error('État historique incohérent ou hors limites.')
}
function author(value){
  check(typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value))
  return value
}
function richState({v,title,blocks}){
  check((v===1 || v===2) && Array.isArray(blocks) && blocks.length>=1 && blocks.length<=384)
  check(title===undefined || typeof title==='string' && title.length<=512 && title.isWellFormed())
  let remaining=192000
  const ids=new Set()
  function text(value){
    check(typeof value==='string' && value.length<=remaining && value.isWellFormed())
    remaining-=value.length
    return value
  }
  return {v,...(title===undefined?{}:{title}),blocks:blocks.map(({id,type,text:value,items,rows})=>{
    check(typeof id==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && !ids.has(id))
    ids.add(id)
    if(type==='list'){
      check(Array.isArray(items) && items.length===3)
      return {id,type,items:items.map(text)}
    }
    if(type==='table'){
      check(Array.isArray(rows) && rows.length===2)
      return {id,type,rows:rows.map(row=>{
        check(Array.isArray(row) && row.length===2)
        return row.map(text)
      })}
    }
    check(type==='heading' || type==='paragraph')
    return {id,type,text:text(value)}
  })}
}

export function historyState(client){
  const state=projection(client)
  const recovery=client.recovery
  if(recovery){
    const {digest,revision,authors}=recovery
    check(state && typeof digest==='string' && /^[0-9a-f]{64}$/.test(digest))
    check(Number.isInteger(revision) && revision>=1 && revision<=4096 &&
      Array.isArray(authors) && authors.length===Math.min(client.after,revision))
    state.recovery={digest,revision,authors:authors.map(author)}
  }
  return state
}

function projection(client){
  const {rich,pdf,project}=client
  check([rich,pdf,project].filter(Boolean).length<=1)
  if(rich){
    const result={kind:'rich',rich:richState(rich)}
    const source=client.source
    if(source!=null){
      // Only the origin authenticated with the initial rich update is exported.
      const {name,format,revision}=source
      check(result.rich.title!==undefined && format==='rich' &&
        typeof revision==='string' && /^[a-f0-9]{64}$/.test(revision) &&
        typeof name==='string' && name.length<=300 && name.isWellFormed() &&
        !/[\x00-\x1f/\\]/.test(name) && name.toLowerCase().endsWith('.guuu.json'))
      result.source={name,format,revision}
    }
    return result
  }
  if(pdf){
    const {hash,pages,notes,authors}=pdf
    validatePdfNotes({hash,pages,notes})
    check(Array.isArray(authors) && authors.length===notes.length)
    return {kind:'pdf',pdf:structuredClone({hash,pages,notes,authors:authors.map(author)})}
  }
  if(!project) return null

  const copy=JSON.parse(stringifyProject(project))
  const board=structuredClone(validateBoard(client.board,copy))
  const {revision,events}=client.calendar
  check(Number.isSafeInteger(revision) && revision>=0 &&
    Buffer.byteLength(JSON.stringify({calendar:events,revision:Math.max(0,revision-1)}))<=45000)
  const calendar={revision,events:validateCalendar(events)}
  const details=copy.tasks.map(task=>{
    const {id}=task
    const description=client.description(id).text
    check(typeof description==='string' && description.length<=36000 && description.isWellFormed())
    const link=client.taskLink(id)
    const entries=client.taskComments(id)
    check(Array.isArray(entries) && entries.length===task.comments.length)
    const comments=entries.map((entry,i)=>{
      check(entry.text===task.comments[i])
      return {author:author(entry.author),text:entry.text}
    })
    // Keep one authoritative copy with the verified author, even for identical
    // consecutive comments. This is a readable projection, not a project import.
    delete task.comments
    return {id,description,comments,link:link===null?null:validateTaskLink(link)}
  })
  return {kind:'project',project:copy,board,calendar,details}
}
