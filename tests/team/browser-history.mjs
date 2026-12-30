// Offline, explicitly requested plaintext recovery. No relay, no permission changes.
import {createHash,randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,unlinkSync,mkdtempSync,openSync,readFileSync,
  realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,isAbsolute,join,resolve,sep} from 'node:path'
import {verifyArchive} from './browser-backup.mjs'
import {openRescue} from './browser-rescue.mjs'
import {historyState} from './history-state.mjs'
import {askPassword} from './browser-password.mjs'
import {teamClient} from './client.mjs'

function check(ok){
  if(!ok) throw Error('Lecture historique refusée.')
}
function privateDirectory(dir){
  check(isAbsolute(dir) && resolve(dir)===dir && realpathSync(dir)===dir)
  const stat=lstatSync(dir)
  check(stat.isDirectory() && stat.uid===process.getuid() && (stat.mode&0o7777)===0o700)
}
export function adminKit(kits,epoch){
  const directory=epoch===1?kits:join(kits,'epoch-'+epoch)
  privateDirectory(directory)
  const fd=openSync(join(directory,'admin-'+epoch+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=fstatSync(fd)
    check(stat.isFile() && stat.nlink===1 && stat.uid===process.getuid() && stat.size<=16384 && (stat.mode&0o7777)===0o600)
    return JSON.parse(readFileSync(fd,'utf8'))
  }finally{closeSync(fd)}
}

async function keyRing(keys,epoch,recovery=false){
  check(keys.length===epoch)
  const ring=new Map()
  for(const [n,secret] of keys){
    check(n===ring.size+1)
    const raw=Buffer.from(secret,'base64')
    try{
      check(raw.length===32)
      ring.set(n,await crypto.subtle.importKey('raw',raw,'AES-GCM',false,recovery && n===epoch?['encrypt','decrypt']:['decrypt']))
    }finally{raw.fill(0)}
  }
  return ring
}

// Comments have no text frontier. Project the entire conversation onto the
// selected Yjs prefix, retaining replies even when the anchor is detached.
export function readHistory(kits,archive,revision,password){
  return replayArchive(kits,archive,revision,password)
}

// The CLI never serializes raw operations. Release them to the offline
// rebuilder only after the signed suffix and the selected prefix both pass.
export async function readRecovery(kits,archive,revision,password){
  const operations=[]
  try{
    const {history,key}=await replayArchive(kits,archive,revision,password,operations)
    check(operations.length===(history.kind?history.revision:0))
    return {history,operations,key}
  }catch(error){
    for(const op of operations) op.bytes.fill(0)
    throw error
  }
}

async function replayArchive(kits,archive,revision,password,operations){
  check(revision===undefined || (Number.isSafeInteger(revision) && revision>=0))
  const rescue=kits.endsWith('.guuu') && lstatSync(kits).isFile()
  let image
  if(rescue){
    image=await openRescue(kits,archive,password??await askPassword())
  }else image=verifyArchive(kits,archive)
  const {bytes,doc,epoch,publicKey}=image
  check(Number.isSafeInteger(epoch) && epoch>0 && epoch<=13)
  const admin=rescue?image.admin:adminKit(kits,epoch)
  const {org,space,authors,device,keys}=admin
  check(admin.doc===doc && admin.epoch===epoch && admin.role==='admin' && device==='admin' &&
    new Map(authors).get(device)===publicKey && keys.length===epoch)
  const ring=await keyRing(keys,epoch,!!operations)
  const commentKeys=await keyRing(admin.commentKeys,epoch)
  const digest=createHash('sha256').update(bytes).digest('hex')
  const temp=mkdtempSync(join(tmpdir(),'team-history-'))
  let db,client
  try{
    const file=join(temp,'archive.sqlite')
    writeFileSync(file,bytes,{mode:0o600,flag:'wx'})
    db=new DatabaseSync(file,{readOnly:true})
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    check(db.prepare('SELECT active FROM quarantine').get()?.active===1)
    const roles=new Map([['admin','admin'],['alice','editor'],['bob','editor'],
      ['reader','reader'],['commenter','commenter'],['guest','commenter']])
    for(const member of admin.members??[]) roles.set(member.device,member.role)
    const directory=new Map(authors)
    const enrolled=new Set()
    for(const row of db.prepare('SELECT org,space,doc,device,role,publicKey FROM devices').all()){
      check(row.org===org && row.space===space && row.doc===doc &&
        directory.get(row.device)===row.publicKey && roles.get(row.device)===row.role)
      enrolled.add(row.device)
    }
    check(enrolled.has(device))
    const counts={text:0,comment:0}
    for(const {channel,n,first,last} of db.prepare(
      'SELECT channel,count(*) n,min(seq) first,max(seq) last FROM messages GROUP BY channel').all()){
      check((channel==='text'||channel==='comment') && first===1 && last===n && n<=4096)
      counts[channel]=n
    }
    const total=counts.text
    if(revision===undefined) revision=total
    check(revision<=total)
    const query=db.prepare('SELECT * FROM messages WHERE channel=? AND seq>? AND seq<=? ORDER BY seq LIMIT 128')
    async function replay(limit){
      client=teamClient({org,space,doc,device,epoch,authors,keys:ring,commentKeys,role:'reader',
        ...(limit>0 && limit<total ? {recoveryLimit:limit} : {}),
        onVerified:operations && limit===revision ? ({v,bytes,author})=>{
          if(v>=3) operations.push({v,bytes,author})
          else bytes.fill(0)
        } : undefined,
        request(route,token,{channel,after}){
          check(route==='pull' && (channel==='text'||channel==='comment'))
          const messages=query.all(channel,after,channel==='text'?limit:counts.comment)
          for(const row of messages){
            const role=roles.get(row.device)
            check(enrolled.has(row.device) && (role==='admin'||role==='editor' && row.v<10 ||
              (role==='commenter' && (channel==='comment'||row.v===9))))
          }
          return {messages}
        }})
      await client.sync()
      check(client.after===limit)
      const projection=historyState(client)
      if(projection){
        check(counts.comment===0)
        return projection
      }
      await client.syncComments()
      const comments=client.comments
      check(comments.reduce((n,c)=>n+1+c.replies.length,0)===counts.comment)
      return {text:client.text,comments}
    }
    // Always authenticate and apply the suffix before exposing an older prefix.
    let state=await replay(total)
    if(revision!==total){
      const kind=state.kind
      check(!kind || revision>0)
      client.close()
      state=await replay(revision)
      check(state.kind===kind)
    }
    const history={revision,total,digest,...state}
    return operations?{history,key:ring.get(epoch)}:history
  }finally{
    client?.close()
    db?.close()
    rmSync(temp,{recursive:true,force:true})
  }
}

// Publish only a complete, synced file. linkSync fails if the destination
// already exists, including a dangling symlink, unlike renameSync.
export function writePrivateCopy(output,content){
  check(typeof content==='string' || Buffer.isBuffer(content))
  check(Buffer.byteLength(content)<=128*1024*1024)
  const parent=dirname(output)
  privateDirectory(parent)
  const tmp=join(parent,'.guuu-'+randomUUID())
  const dir=openSync(parent,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{
    const fd=openSync(tmp,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600)
    try{
      try{
        writeFileSync(fd,content)
        fsyncSync(fd)
      }finally{closeSync(fd)}
      linkSync(tmp,output)
    }finally{unlinkSync(tmp)}
    fsyncSync(dir)
  }finally{closeSync(dir)}
}

async function main([kits,archive,output,number,...extra]){
  check(output && !extra.length)
  if(output==='--list'){
    check(number===undefined)
    const {kind,total,digest}=await readHistory(kits,archive)
    const first=kind?1:0
    const revisions=Array.from({length:total+1-first},(_,i)=>i+first)
    console.log(JSON.stringify({kind,total,digest,revisions}))
    return
  }
  check(number===undefined || /^(0|[1-9][0-9]*)$/.test(number))
  check(isAbsolute(output) && resolve(output)===output && /\.(txt|json)$/.test(output))
  check(!output.startsWith(kits+sep) && !output.startsWith(archive+sep))
  privateDirectory(dirname(output))
  const result=await readHistory(kits,archive,number===undefined?undefined:Number(number))
  check(!result.kind || output.endsWith('.json'))
  const content=output.endsWith('.txt')?result.text:JSON.stringify(result)
  writePrivateCopy(output,content)
  console.log('Copie historique en clair créée hors ligne.')
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await main(process.argv.slice(2))}
  catch{
    console.error('Lecture refusée. Vérifiez l’intégralité du journal signé, le secours ou les kits, la révision et le chemin privé. Les états structurés exigent une sortie JSON.')
    process.exitCode=1
  }
}
