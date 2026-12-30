// Offline, explicitly requested plaintext recovery. No relay, no permission changes.
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdtempSync,openSync,readFileSync,
  realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,isAbsolute,join,resolve,sep} from 'node:path'
import {verifyArchive} from './browser-backup.mjs'
import {openRescue} from './browser-rescue.mjs'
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

async function keyRing(keys,epoch){
  check(keys.length===epoch)
  const ring=new Map()
  for(const [n,secret] of keys){
    check(n===ring.size+1)
    const raw=Buffer.from(secret,'base64')
    try{
      check(raw.length===32)
      ring.set(n,await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']))
    }finally{raw.fill(0)}
  }
  return ring
}

// Comments have no text frontier. Project the entire conversation onto the
// selected Yjs prefix, retaining replies even when the anchor is detached.
export async function readHistory(kits,archive,revision,password){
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
  const ring=await keyRing(keys,epoch)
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
      if(client.project) throw Error('Projet non pris en charge par la récupération TXT.')
      if(client.pdf) throw Error('Annotations PDF non prises en charge par la récupération TXT.')
      if(client.rich) throw Error('Document riche non pris en charge par la récupération TXT.')
      check(client.after===limit)
      await client.syncComments()
      const comments=client.comments
      check(comments.reduce((n,c)=>n+1+c.replies.length,0)===counts.comment)
      return comments
    }
    let comments=await replay(total)
    if(revision!==total){
      client.close()
      comments=await replay(revision)
    }
    return {revision,total,digest,text:client.text,comments}
  }finally{
    client?.close()
    db?.close()
    rmSync(temp,{recursive:true,force:true})
  }
}

async function main([kits,archive,output,number,...extra]){
  check(output && !extra.length)
  if(output==='--list'){
    check(number===undefined)
    const {total,digest}=await readHistory(kits,archive)
    console.log(JSON.stringify({total,digest,revisions:Array.from({length:total+1},(_,i)=>i)}))
    return
  }
  check(number===undefined || /^(0|[1-9][0-9]*)$/.test(number))
  check(isAbsolute(output) && resolve(output)===output && /\.(txt|json)$/.test(output))
  check(!output.startsWith(kits+sep) && !output.startsWith(archive+sep))
  privateDirectory(dirname(output))
  const result=await readHistory(kits,archive,number===undefined?undefined:Number(number))
  const content=output.endsWith('.txt')?result.text:JSON.stringify(result)
  const fd=openSync(output,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600)
  try{writeFileSync(fd,content);fsyncSync(fd)}finally{closeSync(fd)}
  console.log('Copie historique en clair créée hors ligne.')
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await main(process.argv.slice(2))}
  catch{
    console.error('Lecture refusée. Vérifiez l’archive signée, les kits, la révision et le chemin privé du nouveau fichier TXT ou JSON.')
    process.exitCode=1
  }
}
