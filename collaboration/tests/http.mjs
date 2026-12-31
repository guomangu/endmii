// Run only against the disposable cluster created by check.sh.
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {createHash,generateKeyPairSync,randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {realpathSync,statSync} from 'node:fs'
import {request as http} from 'node:http'
import {createInterface} from 'node:readline'
import {teamClient} from '../../portable/team/client.mjs'
import {objects} from './objects.mjs'
import {restartCluster} from './restart.mjs'
import {signMessage,signSnapshot} from '../../portable/team/web-signatures.mjs'

const {PGHOST:host,PGDATA:data}=process.env
assert.match(host,/^\/tmp\/guuu-pg-[a-zA-Z0-9]+$/)
assert.equal(realpathSync(host),host)
assert.equal(statSync(host).mode & 0o777,0o700)
assert.equal(statSync(host).uid,process.getuid())
assert.equal(data,host+'/data')
function sql(input,target=host) {
  const result=spawnSync('psql',['-X','-w','-At','-v','ON_ERROR_STOP=1','-h',target,'-p','5432','-U','guuu','-d','guuu'],
    {input,encoding:'utf8',timeout:10000})
  assert.equal(result.status,0,'Échec fixture PostgreSQL')
  return result.stdout.trim()
}
assert.equal(sql("SELECT current_setting('data_directory'),current_setting('listen_addresses'),inet_server_addr() IS NULL"),data+'||t')
const random=()=>randomBytes(32).toString('hex')
const digest=value=>createHash('sha256').update(value).digest('hex')
const scope={org:'httpteam',space:'shared',doc:'note'}
function member(device,role) {
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const hex=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('hex')
  const token=random()
  sql(`
    INSERT INTO devices(org,device,subject,public_key)
      SELECT org,'${device}','u_${device}',decode('${hex}','hex') FROM organizations WHERE org IN ('httpteam','httpother');
    INSERT INTO members(org,space,device,role)
      SELECT org,'shared','${device}','${role}' FROM organizations WHERE org IN ('httpteam','httpother');
    INSERT INTO sessions(digest,org,space,doc,device,subject,expires_at)
      VALUES (decode('${digest(token)}','hex'),'httpteam','shared','note','${device}','u_${device}',clock_timestamp()+interval '5 minutes');`)
  return {...scope,device,token,role,publicKey:publicKey.export({format:'pem',type:'spki'}),
    privateKey:privateKey.export({format:'pem',type:'pkcs8'})}
}
sql(`INSERT INTO organizations VALUES ('httpteam'),('httpother');
  INSERT INTO spaces(org,space) VALUES ('httpteam','shared'),('httpother','shared');
  INSERT INTO documents(org,space,doc) VALUES ('httpteam','shared','note'),('httpother','shared','note');`)
const a=member('alpha','editor'), b=member('beta','commenter')
const watcher=member('watch','reader')
const authors=[a,b,watcher].map(({device,publicKey})=>[device,publicKey])
const ring=async()=>new Map([[1,await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])]])
const keys=await ring(), commentKeys=await ring()
const text='Essai privé 86728', remark='Commentaire privé 97597'
const privateValues=[a.token,b.token,watcher.token,text,remark,'PRIVATE KEY']
function confidential(value) {
  for(const sample of privateValues) assert.ok(!value.includes(sample),'Fuite dans une trame ou dans les traces')
}
let origin
async function withServer(run,configured=true,target=host,storage=s3) {
  const previousOrigin=origin
  const env={...process.env,PGHOST:target,PGDATA:target+'/data'}
  for(const k of Object.keys(env))if(k.startsWith('GUUU_S3_'))delete env[k]
  if(configured)Object.assign(env,storage.env)
  const child=spawn(process.argv[2],[],{env,stdio:['ignore','pipe','pipe']})
  const closed=once(child,'close')
  const lines=createInterface({input:child.stdout})
  const ready=once(lines,'line',{signal:AbortSignal.timeout(10000)})
  let logs=''
  for(const pipe of [child.stdout,child.stderr])pipe.on('data',chunk=>{logs+=chunk})
  try {
    ;[origin]=await Promise.race([ready,closed.then(()=>{throw Error('Relais arrêté avant écoute')})])
    assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
    await run()
  }finally{
    child.kill('SIGTERM')
    const timer=setTimeout(()=>child.kill('SIGKILL'),3000)
    try{await closed}finally{clearTimeout(timer)}
    origin=previousOrigin
    confidential(logs)
  }
}
function post(route,token,body,extra={}) {
  const wire=JSON.stringify(body)
  confidential(wire)
  return new Promise((resolve,reject)=>{
    const req=http(origin+'/'+route,{method:'POST',agent:false,headers:{
      'content-type':'application/json',authorization:'Bearer '+token,origin,...extra
    }},res=>{
      let data=''
      res.setEncoding('utf8')
      res.on('data',part=>{data+=part})
      res.on('error',reject)
      res.on('end',()=>resolve({status:res.statusCode,data}))
    })
    req.setTimeout(10000,()=>req.destroy(Error('Délai dépassé')))
    req.on('error',reject)
    req.end(wire)
  })
}
const sent=[], cursors=[]
async function request(route,token,body) {
  const {status,data}=await post(route,token,body)
  confidential(data)
  if(status!==200) throw Object.assign(Error('Refus HTTP '+status),{status})
  if(route==='append')sent.push(body)
  if(route==='pull')cursors.push([body.channel,body.after])
  return JSON.parse(data)
}
async function refused(route,token,body,codes,headers) {
  const {status,data}=await post(route,token,body,headers)
  confidential(data)
  assert.ok(codes.includes(status),'Refus attendu pour '+route+', reçu '+status)
}
// Separate organization so these sessions and epochs cannot affect the
// original revocation and expiry assertions.
async function structuredFixture(){
  const org='journals',space='shared'
  const docs=['plain','rich','pdf','project']
  const people=[a,b,member('chief','admin'),member('guest','reader')]
  const authors=people.map(u=>[u.device,u.publicKey])
  const tokens=new Map()
  sql(`INSERT INTO organizations VALUES ('journals');
    INSERT INTO spaces(org,space) VALUES ('journals','shared');
    INSERT INTO devices SELECT 'journals',device,subject,public_key FROM devices WHERE org='httpteam';
    INSERT INTO members(org,space,device,role) SELECT 'journals',space,device,role FROM members WHERE org='httpteam';`)
  for(const u of people) privateValues.push(u.token)
  const rings=new Map()
  for(const doc of docs){
    const keys=await ring()
    keys.set(2,(await ring()).get(1))
    rings.set(doc,keys)
    const rows=people.map(({device})=>{
      const token=random()
      tokens.set(doc+':'+device,token)
      privateValues.push(token)
      return `(decode('${digest(token)}','hex'),'journals','shared','${doc}','${device}','u_${device}',clock_timestamp()+interval '5 minutes')`
    })
    sql(`INSERT INTO documents(org,space,doc) VALUES ('journals','shared','${doc}');
      INSERT INTO sessions(digest,org,space,doc,device,subject,expires_at) VALUES ${rows.join(',')};`)
  }
  const sessions=[]
  function open(doc,role,epoch=1){
    const user=people.find(u=>u.role===role)
    const token=tokens.get(doc+':'+user.device)
    const app=teamClient({...user,token,org,space,doc,keys:rings.get(doc),authors,request,epoch})
    sessions.push(app)
    return app
  }
  const close=()=>sessions.splice(0).forEach(c=>c.close())
  const pdf={hash:random(),pages:[[0,0,200,100]]}
  const note={hash:pdf.hash,page:1,x:12,y:31,text:'Annotation privée 614'}
  const source={name:'Import privé.md',format:'md',revision:random(),text:'Texte privé 312'}
  const richWords=['Alpha 781','Bravo 293']
  const projectName='Projet privé 521',taskName='Action privée 412'
  privateValues.push(pdf.hash,note.text,source.name,source.text,source.revision,...richWords,projectName,taskName,'Journée')
  const records={}
  async function rejectedChange(role,v,head,code){
    // Re-sign a fresh operation to exercise server authorization and mode
    // checks even where the ordinary client would refuse it locally.
    const user=people.find(u=>u.role===role)
    const body={...sent.find(m=>m.v===8),device:user.device,v,
      operation:head.toString(16).padStart(8,'0')+random().slice(8)}
    body.signature=await signMessage(body,user.privateKey)
    await refused('append',tokens.get('project:'+user.device),body,[code])
  }
  const tokenFor=(doc,device)=>tokens.get(doc+':'+device)
  const query=(doc,device,epoch=2)=>({org,space,doc,device,generation:1,epoch,channel:'text'})
  const latest=async(doc,epoch=2)=>{
    const device=people.find(u=>u.role==='reader').device
    return (await request('latest',tokenFor(doc,device),query(doc,device,epoch))).snapshot
  }
  async function invalidSnapshot(original,role,patch,status){
    const user=people.find(u=>u.role===role)
    const body={...original,...patch,device:user.device}
    body.signature=await signSnapshot(body,user.privateKey)
    await refused('snapshot',tokenFor(body.doc,user.device),body,[status])
  }
  async function publish(){
    try{
      const plain=open('plain','editor'),other=open('plain','admin')
      const race=await Promise.allSettled([plain.initialize(source),other.initialize(source)])
      assert.deepEqual(race.map(r=>r.value??r.reason.status).sort(),[1,409])
      await plain.sync()
      assert.equal(plain.text,source.text)
      await plain.insert(0,'1 ')
      await plain.sync()
      const [left,right]=['editor','admin'].map(role=>open('rich',role))
      await left.initializeRich()
      await Promise.all([left.sync(),right.sync()])
      await Promise.all([left,right].map((c,i)=>c.editRich({id:'0'.repeat(32),index:0,length:0,value:richWords[i]})))
      await Promise.all([left.sync(),right.sync()])
      await left.sync()
      await right.sync()
      assert.deepEqual(left.rich,right.rich)
      for(const word of richWords) assert(left.rich.blocks[0].text.includes(word))
      records.rich=left.rich
      const p=open('pdf','admin'),q=open('pdf','editor')
      await p.initializePdf(pdf)
      await q.sync()
      const results=await Promise.all([p.addPdfNote(note),q.addPdfNote({...note,x:42})])
      assert.deepEqual(results.sort(),[2,3])
      await Promise.all([p.sync(),q.sync()])
      assert.deepEqual(p.pdf,q.pdf)
      assert.equal(p.pdf.notes.length,2)
      records.pdf=p.pdf
      const owner=open('project','admin'),editor=open('project','editor'),commenter=open('project','commenter')
      await owner.initializeProject(projectName)
      await owner.addTask({title:taskName})
      const {id}=owner.project.tasks[0]
      await editor.sync()
      const changes=await Promise.allSettled([owner.updateTask(id,1,{status:'doing'}),editor.updateTask(id,1,{priority:'high'})])
      assert.equal(changes.filter(r=>r.value===3).length,1)
      assert.equal(changes.find(r=>r.status==='rejected').reason.code,'TASK_CONFLICT')
      await commenter.sync()
      await commenter.commentTask(id,remark)
      await owner.sync()
      assert.deepEqual(owner.taskComments(id),[{author:b.device,text:remark}])
      await rejectedChange('commenter',8,4,403)
      await rejectedChange('reader',9,4,403)
      await rejectedChange('editor',10,4,403)
      await rejectedChange('admin',11,4,409)
      await rejectedChange('admin',6,4,409)
      await owner.archiveProject(4,true)
      await rejectedChange('admin',8,5,409)
      await rejectedChange('commenter',9,5,409)
      await rejectedChange('editor',11,5,403)
      assert.equal((await request('append',tokens.get('project:'+b.device),sent.find(m=>m.v===9))).seq,4)
      await owner.archiveProject(5,false)
      await owner.updateTask(id,3,{status:'done'})
      await owner.saveCalendar(0,[{uid:'jour',title:'Journée',allDay:true,start:'2026-05-02',end:'2026-05-03'}])
      records.calendar=owner.calendar
      records.project=owner.project
      assert.equal(records.project.tasks[0].status,'done')
      // Simultaneous transition to object mode must not strand a legacy row.
      await withServer(async()=>assert.equal(await left.saveSnapshot(),3),false)
      assert.equal(s3.events.length,0)
      const previous=await latest('rich',1)
      assert.equal(previous.frontier,3)
      assert.equal(s3.events.length,0)
      assert.equal(sql("SELECT payload IS NOT NULL FROM snapshots WHERE org='journals' AND doc='rich'"),'t')
      sql("UPDATE spaces SET epoch=2 WHERE org='journals'")
      await refused('append',tokens.get('project:'+b.device),sent.find(m=>m.v===9),[409])
      plain.setEpoch(2,rings.get('plain').get(2))
      assert.equal(await latest('rich'),null)
      await refused('snapshot',tokenFor('rich',previous.device),previous,[409])
      await refused('latest',tokenFor('rich',a.device),query('rich',a.device,1),[409])
      await refused('latest',tokenFor('rich',a.device),{...query('rich',a.device),generation:2},[409])
      for(const app of [left,right]) app.setEpoch(2,rings.get('rich').get(2))
      // Two independently sealed snapshots compete at one exact frontier.
      s3.fail='lost'
      const contenders=await Promise.allSettled([left.saveSnapshot(),right.saveSnapshot()])
      assert.deepEqual(contenders.map(r=>r.value??r.reason.status).sort(),[3,409])
      const winner=await latest('rich')
      assert.equal(winner.epoch,2)
      assert(s3.events.includes('lost'))
      const t=tokenFor('rich',winner.device)
      assert.equal((await request('snapshot',t,winner)).frontier,3)
      assert.deepEqual(s3.events.slice(-2),['PUT412','GET200'])
      const checked=s3.events.length
      const cipher=(winner.cipher[0]==='A'?'B':'A')+winner.cipher.slice(1)
      await refused('snapshot',t,{...winner,cipher},[403])
      for(const role of ['reader','commenter'])await invalidSnapshot(winner,role,{},403)
      for(const frontier of [2,4])await invalidSnapshot(winner,'editor',{frontier},409)
      await invalidSnapshot(winner,'editor',{generation:2},409)
      for(const doc of ['pdf','project']){
        await invalidSnapshot(winner,'editor',{doc,frontier:doc==='pdf'?3:7},409)
        assert.equal(await latest(doc),null)
      }
      assert.equal(s3.events.length,checked)
      assert.deepEqual(await latest('rich'),winner)
      await left.editRich({id:'0'.repeat(32),index:0,length:0,value:'2 '})
      await left.sync()
      records.rich=left.rich
      await refused('snapshot',t,winner,[409])
      s3.fail='collision'
      await assert.rejects(plain.saveSnapshot(),{status:503})
      assert.deepEqual(s3.events.slice(-2),['PUT412','GET200'])
      assert.equal(await latest('plain'),null)
      s3.fail='conflict'
      assert.equal(await plain.saveSnapshot(),2)
      assert.deepEqual(s3.events.slice(-4),['PUT409','GET404','PUT200','GET200'])
      const copy=await latest('plain')
      assert.equal(copy.frontier,2)
      assert.equal(sql("SELECT count(*) FROM snapshots WHERE org='journals' AND payload IS NULL AND octet_length(object_sha256)=32"),'2')
      await withServer(async()=>{
        await assert.rejects(latest('plain'),{status:503})
      },false)
      await plain.insert(0,'2 ')
      await plain.sync()
      assert.equal(plain.text,'2 1 '+source.text)
    }finally{close()}
  }
  async function replay(freshSession){
    try{
      for(const doc of docs){
        if(freshSession){
          const previous=tokenFor(doc,'guest')
          await refused('pull',previous,{...query(doc,'guest'),after:0},[401])
          tokens.set(doc+':guest',freshSession(org,doc,'guest'))
        }
        const reader=open(doc,'reader',2)
        if(doc==='plain' || doc==='rich'){
          cursors.length=0
          const frontier=doc==='plain'?2:3
          assert.equal(await reader.restoreSnapshot(),frontier)
          assert.equal(reader.snapshotVerifiedLocally,false)
          assert.deepEqual(cursors,[['text',0]])
          if(doc==='plain')assert.equal(reader.text,'1 '+source.text)
          else assert(!reader.rich.blocks[0].text.startsWith('2 '))
          await reader.sync()
          assert.equal(reader.after,frontier+1)
          assert.deepEqual(cursors[1],['text',frontier])
        }else await reader.sync()
        if(doc==='plain')assert.equal(reader.text,'2 1 '+source.text)
        else assert.deepEqual(reader[doc],records[doc])
        if(doc==='project'){
          assert.deepEqual(reader.calendar,records.calendar)
          assert.equal(reader.calendar.events[0].title,'Journée')
          assert.deepEqual(reader.taskComments(reader.project.tasks[0].id),[{author:b.device,text:remark}])
        }
      }
      if(freshSession)return
      for(const fault of ['down','corrupt']){
        s3.fail=fault
        const recovery=open('plain','reader',2)
        await assert.rejects(recovery.restoreSnapshot(),{status:503})
        assert.equal(recovery.after,0)
        await recovery.sync()
        assert.equal(recovery.text,'2 1 '+source.text)
        s3.fail=null
      }
      const admin=open('plain','admin',2)
      await admin.sync()
      s3.onPut=()=>sql("SET lock_timeout='1s'; UPDATE members SET revoked=true WHERE org='journals' AND device='chief'")
      await assert.rejects(admin.saveSnapshot(),{status:403})
      assert.equal(s3.onPut,null)
      const old=await latest('plain')
      assert.equal(old.frontier,2)
      assert.equal(old.device,a.device)
      sql("UPDATE members SET revoked=true WHERE org='journals' AND device='alpha'")
      assert.equal(await latest('plain'),null)
      await refused('latest',tokenFor('plain',a.device),query('plain',a.device),[403])
      await refused('snapshot',tokenFor('plain',a.device),old,[403])
      const fallback=open('plain','reader',2)
      assert.equal(await fallback.restoreSnapshot(),0)
      await fallback.sync()
      assert.equal(fallback.text,'2 1 '+source.text)
      assert.equal(sql("SELECT array_agg(DISTINCT version ORDER BY version)::text FROM messages WHERE org='journals'"),'{1,2,3,4,5,6,7,8,9,10,11}')
    }finally{close()}
  }
  return {publish,replay}
}
const structured=await structuredFixture()
const presenceKeys=await ring()
const client=(user,transport=request)=>teamClient({...user,keys,commentKeys,presenceKeys,authors,request:transport})
let beforeRestart
function durableState(){
  // Compare row identities across every public application table. Locks
  // alone do not change xmin. No row contents are returned or printed.
  const tables=sql("SELECT quote_ident(tablename) FROM pg_tables WHERE schemaname='public' ORDER BY 1").split('\n')
  return digest(tables.join(',')+sql(tables.map((table,i)=>
    `SELECT ${i} AS n,ctid::text AS row_id,xmin::text AS version FROM public.${table}`
  ).join(' UNION ALL ')+' ORDER BY 1,2,3'))
}
async function livePresence(){
  const otherToken=random()
  privateValues.push(otherToken)
  sql(`INSERT INTO sessions(digest,org,space,doc,device,subject,expires_at)
    VALUES (decode('${digest(otherToken)}','hex'),'httpother','shared','note','beta','u_beta',clock_timestamp()+interval '5 minutes')`)
  const before=durableState()
  let packet,received
  const editor=client(a,async(route,token,body)=>{
    const result=await request(route,token,body)
    if(route==='presence')received=result.messages
    return result
  })
  const reader=client(watcher,async(route,token,body)=>{
    if(route==='presence')packet=body
    return request(route,token,body)
  })
  const other=client({...b,token:otherToken,org:'httpother'})
  const concurrent=client(b,async(route,token,body)=>{
    assert.equal(route,'presence')
    const both=await Promise.all([post(route,token,body),post(route,token,body)])
    assert.deepEqual(both.map(r=>r.status).sort(),[200,400])
    for(const r of both)confidential(r.data)
    return JSON.parse(both.find(r=>r.status===200).data)
  })
  try{
    await Promise.all([editor.sync(),reader.sync()])
    await reader.presence(1,6)
    const first=packet
    assert.deepEqual(await editor.presence(2,2),[{device:watcher.device,start:1,end:6,expires:Number(first.operation)+6000}])
    assert.deepEqual(await other.presence(),[])
    await refused('presence',watcher.token,{...first,org:'httpother'},[401])
    await refused('presence',watcher.token,{...first,epoch:2},[409])
    await refused('presence',watcher.token,{...first,generation:2},[409])
    await reader.leave()
    assert.equal(packet.cipher,'leave')
    await refused('presence',watcher.token,first,[400])
    await refused('presence',watcher.token,packet,[400])
    assert.deepEqual(await editor.presence(),[])
    for(const delta of [-7000,60000]){
      const stale={...first,operation:String(Date.now()+delta)}
      stale.signature=await signMessage(stale,watcher.privateKey)
      await refused('presence',watcher.token,stale,[400])
    }
    const altered={...first,operation:String(Date.now()),cipher:'leave'}
    await refused('presence',watcher.token,altered,[403])
    await concurrent.presence()
    assert.deepEqual((await editor.presence()).map(p=>p.device),[b.device])
    await reader.presence(3,3)
    await wait(Math.max(0,Number(packet.operation)+6010-Date.now()))
    assert.deepEqual(await editor.presence(),[])
    assert.equal(received.length,0)
    await refused('presence',watcher.token,packet,[400])
    await reader.presence(4,4)
    beforeRestart=packet
    assert.equal((await editor.presence())[0].start,4)
    assert.equal(durableState(),before)
  }finally{for(const c of [editor,reader,other,concurrent])c.close()}
}
async function afterRestart(){
  const editor=client(a),reader=client(watcher)
  try{
    assert.deepEqual(await editor.presence(),[])
    assert(Date.now()<Number(beforeRestart.operation)+6000,'La reprise doit précéder l’expiration')
    await refused('presence',watcher.token,beforeRestart,[400])
    await reader.presence()
    assert.equal((await editor.presence())[0].device,watcher.device)
    sql("UPDATE members SET revoked=true WHERE org='httpteam' AND device='watch'")
    assert.deepEqual(await editor.presence(),[])
    await assert.rejects(reader.presence(),{status:403})
  }finally{editor.close();reader.close()}
}
const pull={...scope,device:a.device,generation:1,epoch:1,channel:'text',after:0}
// Observe the actual backends, not merely successful HTTP responses. A
// transaction dropped on denial may still be finishing its queued rollback.
async function idlePool(){
  const until=performance.now()+2000
  for(;;){
    const [pids,idle]=sql(`SELECT array_agg(pid ORDER BY pid),
      bool_and(state='idle' AND xact_start IS NULL)
      FROM pg_stat_activity WHERE datname='guuu' AND application_name='guuu_relay'`).split('|')
    const count=pids.match(/[0-9]+/g)?.length??0
    assert.ok(count>=1 && count<=16,'Nombre de connexions du relais hors limites')
    if(idle==='t')return pids
    assert.ok(performance.now()<until,'Transaction PostgreSQL non libérée')
    await wait(10)
  }
}
async function parallelReads(){
  const holder=spawn('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-h',host,'-p','5432','-U','guuu','-d','guuu'],
    {stdio:['pipe','pipe','ignore']})
  const closed=once(holder,'close')
  const lines=createInterface({input:holder.stdout})
  const locked=once(lines,'line',{signal:AbortSignal.timeout(5000)})
  try{
    holder.stdin.write(`BEGIN;
      SET LOCAL idle_in_transaction_session_timeout='30s';
      SELECT 1 FROM public.spaces s JOIN public.documents d USING(org,space)
      WHERE org='httpteam' AND space='shared' AND doc='note' FOR SHARE OF s,d;
`)
    assert.equal((await Promise.race([locked,closed.then(()=>[])]))[0],'1')
    // Two waves of the maximum HTTP concurrency must finish under FOR SHARE.
    await Promise.all(Array.from({length:32},async()=>{
      const {messages}=await request('pull',a.token,pull)
      assert.equal(messages.length,1)
      assert.ok(messages[0].seq===1 && messages[0].signature===sent[0].signature)
    }))
    const pids=await idlePool()
    await request('pull',a.token,pull)
    assert.equal(await idlePool(),pids,'Connexion non réutilisée')
    await refused('pull',b.token,pull,[401,403])
    await idlePool()
  }finally{
    holder.stdin.end('ROLLBACK;\n')
    assert.equal((await closed)[0],0)
  }
}
const s3=await objects(privateValues,confidential)
try{
await withServer(async()=>{
  const alice=client(a),bob=client(b)
  try{
    await alice.insert(0,text)
    await alice.sync()
    await bob.sync()
    assert.equal(bob.text,text)
    await bob.comment(0,5,remark)
    await alice.syncComments()
    assert.equal(alice.comments[0].text,remark)
    assert.equal(alice.comments[0].device,b.device)
    const [first,comment]=sent
    assert.equal((await request('append',a.token,first)).seq,1)
    assert.equal((await request('append',b.token,comment)).seq,1)
    const forged={...first,signature:await signMessage(first,b.privateKey)}
    await refused('append',a.token,forged,[403])
    const tampered={...first,cipher:(first.cipher[0]==='A'?'B':'A')+first.cipher.slice(1)}
    await refused('append',a.token,tampered,[403])
    await refused('append',a.token,{...tampered,signature:await signMessage(tampered,a.privateKey)},[409])
    const unauthorized={...first,device:b.device,operation:random()}
    await refused('append',b.token,{...unauthorized,signature:await signMessage(unauthorized,b.privateKey)},[403])
    await refused('append',a.token,{...first,operation:random()},[403])
    await refused('pull',random(),pull,[401])
    await refused('pull',a.token,pull,[415],{'content-type':'text/plain'})
    await refused('pull',a.token,{...pull,after:Number.MAX_SAFE_INTEGER+1},[400])
    await refused('pull',a.token,{...pull,doc:'x'.repeat(2049)},[413])
    await refused('append',b.token,{...comment,cipher:'A'.repeat(18004)},[400])
    await refused('append',a.token,{...first,cipher:'A'.repeat(900004)},[400])
    await refused('append',a.token,{...first,cipher:'A'.repeat(902049)},[413])
    await refused('pull',b.token,pull,[401,403])
    await refused('pull',a.token,{...pull,org:'httpother'},[401,403])
    await refused('pull',a.token,{...pull,subject:'u_alpha'},[400,422])
    await refused('pull',a.token,pull,[400,403],{host:'foreign.invalid'})
    await refused('pull',a.token,pull,[400,403],{origin:'https://foreign.invalid'})
  }finally{alice.close();bob.close()}
  await parallelReads()
  await structured.publish()
  await livePresence()
  // Restart only PostgreSQL first. The first request on the same relay must
  // reauthenticate and read the committed ciphertext without any HTTP retry.
  await restartCluster()
  const resumed=client(a)
  try{
    await resumed.sync()
    assert.equal(resumed.text,text)
    assert.equal(resumed.after,1)
    await refused('pull',b.token,pull,[401,403])
    await idlePool()
  }finally{resumed.close()}
})
if(process.argv[3]==='--recovery'){
  const {exerciseRecovery}=await import('./recovery.mjs')
  async function replay(target,newS3){
    assert.notEqual(target,host)
    assert.equal(sql("SELECT current_setting('data_directory'),current_setting('listen_addresses'),inet_server_addr() IS NULL",target),target+'/data||t')
    function freshSession(org,doc,device){
      const token=random()
      privateValues.push(token)
      sql(`INSERT INTO sessions(digest,org,space,doc,device,subject,expires_at)
        VALUES (decode('${digest(token)}','hex'),'${org}','shared','${doc}','${device}','u_${device}',clock_timestamp()+interval '5 minutes')`,target)
      return token
    }
    await withServer(async()=>{
      await refused('pull',watcher.token,{...pull,device:watcher.device},[401])
      const reader=client({...watcher,token:freshSession(scope.org,scope.doc,watcher.device)})
      try{
        await reader.sync()
        await reader.syncComments()
        assert.equal(reader.text,text)
        assert.equal(reader.after,1)
        assert.equal(reader.comments.length,1)
        assert.equal(reader.comments[0].text,remark)
        assert.equal(reader.comments[0].device,b.device)
      }finally{reader.close()}
      await structured.replay(freshSession)
    },true,target,newS3)
  }
  await exerciseRecovery({host,s3,sql,privateValues,confidential,replay})
}else await withServer(async()=>{
  await afterRestart()
  const fresh=client(a)
  try{
    cursors.length=0
    await fresh.sync()
    await fresh.syncComments()
    assert.deepEqual(cursors,[['text',0],['comment',0]])
    for(const channel of ['text','comment']){
      const finalPage=await request('pull',a.token,{...pull,channel})
      assert.equal(finalPage.more,false)
      assert.equal(finalPage.messages.length,1)
      const end=await request('pull',a.token,{...pull,channel,after:1})
      assert.deepEqual(end,{messages:[],more:false})
    }
    assert.equal(fresh.text,text)
    assert.equal(fresh.after,1)
    assert.equal(fresh.comments.length,1)
    assert.equal(fresh.comments[0].text,remark)
    sql("UPDATE members SET revoked=true WHERE org='httpteam' AND device='beta'")
    await refused('append',b.token,sent[1],[401,403])
    await refused('pull',b.token,{...pull,device:b.device},[401,403])
    sql("UPDATE sessions SET issued_at=clock_timestamp()-interval '2 minutes', expires_at=clock_timestamp()-interval '1 minute' WHERE org='httpteam' AND device='alpha'")
    await refused('append',a.token,sent[0],[401])
    await refused('pull',a.token,pull,[401])
    assert.equal(sql("SELECT count(*) FROM messages WHERE org='httpother'"),'0')
    assert.equal(sql("SELECT count(*) FROM messages WHERE org='httpteam'"),'2')
  }finally{fresh.close()}
  await structured.replay()
})
}finally{await s3.close()}
console.log('HTTP Axum · S3 SigV4, présence éphémère, journaux v1 à v11, instantanés TXT et riches après redémarrage, client portable, commentaires, signatures, isolation, retrait et expiration vérifiés')
