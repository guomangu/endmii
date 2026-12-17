import {memberPolicy} from './iam.js'
import {decodeInvitation,encodeInvitation} from './invitation.js'
import {resolvedId,openInvited} from './engine.js'
import {normalize} from './s3.js'

export class ShareError extends Error {}
function check(ok,message) {
  if(!ok) throw new ShareError(message)
}
const inboxName=/^inbox-[0-9a-f]{64}$/
function active(session) {
  check(session?.access==='owner' && !session.locked,'Compte propriétaire requis.')
}
function validatePhrase(phrase) {
  check(typeof phrase==='string' && phrase.length<=4096 && [...phrase].length>=12 &&
    !/[\uD800-\uDFFF]/u.test(phrase),'Choisissez une phrase dédiée de 12 caractères minimum.')
}
function policyIdentity(session){
  return session.version===2 ? session.reference : session.id
}
export async function issue(session,role,bucket,ownerPassword,phrase) {
  active(session)
  validatePhrase(phrase)
  check(ownerPassword!==phrase,'Choisissez une phrase distincte du mot de passe propriétaire.')
  const hostname=new URL(session.coordinates.url).hostname
  check(typeof bucket==='string' && hostname.startsWith(bucket+'.'),
    'Le nom du bucket doit correspondre à l’origine du compte.')
  try {
    memberPolicy(bucket,role,role==='depositor'?null:policyIdentity(session),role==='reader'?null:'0'.repeat(64))
  } catch { throw new ShareError('Vérifiez le nom du bucket et les droits sélectionnés.') }
  const {payload,inboxSession,inboxPassword}=await session.invite(role,ownerPassword,phrase)
  try {
    active(session)
    const invitation=await encodeInvitation(payload,phrase)
    active(session)
    const iam=memberPolicy(bucket,role,payload.space?policyIdentity(session):null,inboxSession?policyIdentity(inboxSession):null)
    const policy=new Blob([JSON.stringify(iam,null,2)],{type:'application/json'})
    return {invitation,policy,inboxSession,inboxPassword}
  } catch(error) {
    inboxSession?.lock()
    throw error
  }
}

export async function join(file,phrase,credentials) {
  validatePhrase(phrase)
  let payload
  try { payload=await decodeInvitation(file,phrase) }
  catch { throw new ShareError('Invitation illisible ou phrase incorrecte.') }
  const {url,region,space,inbox}=payload
  const {expected}=credentials
  if(expected!==undefined) check(expected?.role===payload.role && expected.url===url &&
    expected.region===region && expected.username===(space||inbox).username,
    'Les informations du lien ne correspondent pas à cette invitation.')
  // La destination du transport est imposée par la personne qui fournit les clés.
  const confirmed=credentials.url.trim().toLowerCase().replace(/\/$/,'')
  check(confirmed===url,'L’origine confirmée ne correspond pas à cette invitation.')
  const config={url:confirmed,region,accessKey:credentials.accessKey,secretKey:credentials.secretKey}
  const sessions=[]
  try {
    for(const [descriptor,access] of [[space,'reader'],[inbox,'inbox']]) {
      if(!descriptor) continue
      const origin=normalize({...config,username:descriptor.username})
      const id=await resolvedId({...origin,reference:descriptor.reference})
      check(!sessions.some(s=>s.id===id),'Espaces de l’invitation incompatibles.')
      sessions.push(await openInvited(config,phrase,descriptor,access))
    }
    return sessions
  } catch(error) {
    for(const session of sessions) session.lock()
    throw error
  }
}

export async function approve(source,target,id,report=()=>{}) {
  active(source)
  active(target)
  check(source.id!==target.id && inboxName.test(source.label) && !inboxName.test(target.label),
    'Choisissez une boîte de dépôt et un compte propriétaire distinct.')
  const entry=source.entries.find(item=>item.id===id)
  check(entry && !entry.folder,'Sélectionnez un fichier de la boîte.')
  const blocks=source.chunks(id)
  let offset=0
  const file={
    name:entry.name,type:entry.type,size:entry.size,
    slice(start,end) {
      return {async arrayBuffer() {
        active(source)
        active(target)
        check(start===offset && start<entry.size,'Lecture non séquentielle du dépôt.')
        const {value,done}=await blocks.next()
        check(!done && value.length===end-start,'Dépôt incomplet.')
        offset+=value.length
        return value.buffer.slice(value.byteOffset,value.byteOffset+value.length)
      }}
    }
  }
  try {
    await target.upload('',[file],report)
  } finally { await blocks.return() }
}
