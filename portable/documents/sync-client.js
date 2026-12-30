import {checkTaskLink,validateTaskLink} from './task-link.js'
// For the isolated loopback lab only. Sign against the synthetic host, keeping
// Chromium's ordinary CORS preflights and response header filtering in place.
import {createKeys,unlockKeys} from '../crypto.js'
import {bounded} from '../s3.js'
import {writeTransfer,readTeamCopy,teamImport} from './team-transfer.js'
import {backupSync} from './sync-archive.js'
import {openDrafts} from './sync-drafts.js'
import {openDocuments} from './documents.js'
import {qualifyDocumentStore} from './s3-store.js'

const config={url:'https://docs.s3.example.invalid',username:'demo',region:'eu-west-1',
  accessKey:'TESTKEY',secretKey:'TESTSECRET'}
const loopback=value=>typeof value==='string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(value)
  && new URL(value).origin===value
function check(ok){
  if(!ok) throw Error('Synchronisation locale indisponible.')
}

let transport
function attach(baseUrl){
  if(!transport){
    const original=window.fetch
    function route(input,options){
      if(typeof input==='string' && input.startsWith(config.url+'/')){
        const target=new URL(input)
        check(target.origin===config.url)
        return original.call(window,baseUrl+target.pathname+target.search,
          {...options,redirect:'error',credentials:'omit'})
      }
      return original.call(window,input,options)
    }
    transport={original,route,baseUrl,users:0}
    window.fetch=route
  }
  check(transport.baseUrl===baseUrl && window.fetch===transport.route)
  transport.users++
  return ()=>{
    if(--transport.users===0){
      if(window.fetch===transport.route) window.fetch=transport.original
      transport=null
    }
  }
}

export async function connect(password,signal,link=null){
  check(loopback(location.origin) && signal instanceof AbortSignal)
  const controller=new AbortController()
  let docs,drafts,detach,archiveContext
  function lock(){
    if(controller.signal.aborted) return
    signal.removeEventListener('abort',lock)
    archiveContext=null
    controller.abort()
    docs?.lock()
    try{ drafts?.close() }finally{ detach?.() }
  }
  function guard(){
    signal.throwIfAborted()
    controller.signal.throwIfAborted()
  }
  async function published(id,revision){
    guard()
    const history=await docs.history(id)
    guard()
    check(history.includes(revision))
    const doc=await docs.read(id,revision)
    guard()
    const head=await docs.read(id)
    guard()
    check(head.revision===history[0] && !head.deleted && doc.revision===revision &&
      !doc.deleted && doc.id===id && ['txt','md','rich'].includes(doc.format))
    return doc
  }
  async function transfer(id,revision,candidate){
    guard()
    const {wrapped,scope:profileScope}=archiveContext
    return writeTransfer({docs,wrapped,profileScope,guard},id,revision,candidate)
  }
  async function previewTeam(bytes,password){
    guard()
    const {wrapped,scope:profileScope}=archiveContext
    return readTeamCopy(bytes,password,{wrapped,profileScope,guard})
  }
  async function importTeam(preview){
    guard()
    const result=await docs.importOnce(teamImport(preview))
    guard()
    return result
  }
  async function backup(candidate){
    guard()
    const result=await backupSync(archiveContext,candidate)
    guard()
    return result
  }
  async function request(path,options){
    guard()
    const response=await fetch(path,{...options,mode:'same-origin',cache:'no-store',
      credentials:'omit',redirect:'error',signal:controller.signal})
    guard()
    return response
  }
  async function envelope(){
    const response=await request('/envelope')
    guard()
    if(response.status===404) return null
    check(response.status===200)
    const bytes=await bounded(response,184)
    guard()
    check(bytes.length===184)
    return bytes
  }
  signal.addEventListener('abort',lock,{once:true})
  try{
    const response=await request('/config.json')
    guard()
    check(response.status===200)
    const raw=await bounded(response,2048)
    guard()
    const {space,prefix,baseUrl}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))
    check(loopback(baseUrl) && baseUrl!==location.origin &&
      typeof space==='string' && /^[a-f0-9]{64}$/.test(space) &&
      typeof prefix==='string' && /^guuu\/v2\/[a-f0-9]{64}\/$/.test(prefix))
    const scope='GUUU-document-sync-v1|'+prefix+space
    if(link!==null) check(checkTaskLink(link).space===space)
    let wrapped=await envelope()
    guard()
    if(!wrapped){
      check(link===null)
      const created=await createKeys(password,scope)
      guard()
      const result=await request('/envelope',{method:'PUT',body:created.envelope,
        headers:{'Content-Type':'application/octet-stream','If-None-Match':'*'}})
      guard()
      check(result.ok || result.status===412)
      // Always unlock the persisted winner, including concurrent initialization.
      wrapped=await envelope()
      guard()
      check(wrapped)
    }
    const key=await unlockKeys(wrapped,password,scope)
    guard()
    password=null
    if(link!==null) checkTaskLink(link)
    detach=attach(baseUrl)
    const store=await qualifyDocumentStore({config,prefix,space,signal:controller.signal})
    guard()
    docs=openDocuments({key,space,store})
    if(link!==null){
      const {id,revision}=checkTaskLink(link)
      const linked=await published(id,revision)
      guard()
      checkTaskLink(link)
      lock()
      return {linked}
    }
    async function taskLink(id,revision){
      const result=validateTaskLink({space,id,revision})
      await published(id,revision)
      guard()
      return result
    }
    const opened=await openDrafts({key,space,signal:controller.signal})
    // An abort during IndexedDB initialization may already have run lock().
    if(controller.signal.aborted) opened.close()
    guard()
    drafts=opened
    archiveContext={space,key,wrapped,scope,store,drafts,guard}
    return {...docs,drafts,lock,backup,transfer,previewTeam,importTeam,taskLink}
  }catch(error){
    lock()
    throw error
  }finally{ password=null }
}
