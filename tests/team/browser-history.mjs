// Offline, explicitly requested plaintext recovery. No relay, no permission changes.
import {DatabaseSync} from 'node:sqlite'
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdtempSync,openSync,readFileSync,
  realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,isAbsolute,join,resolve,sep} from 'node:path'
import {verifyArchive} from './browser-backup.mjs'
import {teamClient} from './client.mjs'

function check(ok){
  if(!ok) throw Error('Lecture historique refusée.')
}
function privateDirectory(dir){
  check(isAbsolute(dir) && resolve(dir)===dir && realpathSync(dir)===dir)
  const stat=lstatSync(dir)
  check(stat.isDirectory() && stat.uid===process.getuid() && (stat.mode&0o7777)===0o700)
}
function adminKit(kits,epoch){
  const directory=epoch===1?kits:join(kits,'epoch-'+epoch)
  privateDirectory(directory)
  const fd=openSync(join(directory,'admin-'+epoch+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=fstatSync(fd)
    check(stat.isFile() && stat.nlink===1 && stat.uid===process.getuid() && stat.size<=16384 && (stat.mode&0o7777)===0o600)
    return JSON.parse(readFileSync(fd,'utf8'))
  }finally{closeSync(fd)}
}

async function readHistory(kits,archive,output){
  const {bytes,doc,epoch,publicKey}=verifyArchive(kits,archive)
  check(Number.isSafeInteger(epoch) && epoch>0 && epoch<=13)
  const admin=adminKit(kits,epoch)
  const {org,space,authors,device,keys}=admin
  check(admin.doc===doc && admin.epoch===epoch && admin.role==='admin' && device==='admin' &&
    new Map(authors).get(device)===publicKey && keys.length===epoch)
  const ring=new Map()
  for(const [n,secret] of keys){
    check(n===ring.size+1)
    const raw=Buffer.from(secret,'base64')
    try{
      check(raw.length===32)
      ring.set(n,await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']))
    }finally{raw.fill(0)}
  }
  const temp=mkdtempSync(join(tmpdir(),'team-history-'))
  let db,client
  try{
    const file=join(temp,'archive.sqlite')
    writeFileSync(file,bytes,{mode:0o600,flag:'wx'})
    db=new DatabaseSync(file,{readOnly:true})
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    check(db.prepare('SELECT active FROM quarantine').get()?.active===1)
    const query=db.prepare("SELECT * FROM messages WHERE channel='text' AND seq>? ORDER BY seq LIMIT 128")
    client=teamClient({org,space,doc,device,epoch,authors,keys:ring,role:'reader',
      request(route,token,{channel,after}){
        check(route==='pull' && channel==='text')
        return {messages:query.all(after)}
      }})
    await client.sync()
    check(client.after===db.prepare("SELECT count(*) AS n FROM messages WHERE channel='text'").get().n)
    check(isAbsolute(output) && resolve(output)===output && output.endsWith('.txt'))
    check(!output.startsWith(kits+sep) && !output.startsWith(archive+sep))
    privateDirectory(dirname(output))
    const fd=openSync(output,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600)
    try{writeFileSync(fd,client.text);fsyncSync(fd)}finally{closeSync(fd)}
  }finally{
    client?.close()
    db?.close()
    rmSync(temp,{recursive:true,force:true})
  }
}

try{
  check(process.argv.length===5)
  await readHistory(...process.argv.slice(2))
  console.log('Copie historique en clair créée hors ligne.')
}catch{
  console.error('Lecture refusée. Vérifiez l’archive signée, les kits et le chemin privé du nouveau fichier TXT.')
  process.exitCode=1
}
