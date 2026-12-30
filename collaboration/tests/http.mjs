// Run only against the disposable cluster created by check.sh.
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {createHash,generateKeyPairSync,randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {realpathSync,statSync} from 'node:fs'
import {request as http} from 'node:http'
import {createInterface} from 'node:readline'
import {teamClient} from '../../portable/team/client.mjs'
import {signMessage} from '../../portable/team/web-signatures.mjs'

const {PGHOST:host,PGDATA:data}=process.env
assert.match(host,/^\/tmp\/guuu-pg-[a-zA-Z0-9]+$/)
assert.equal(realpathSync(host),host)
assert.equal(statSync(host).mode & 0o777,0o700)
assert.equal(statSync(host).uid,process.getuid())
assert.equal(data,host+'/data')
function sql(input) {
  const result=spawnSync('psql',['-X','-w','-At','-v','ON_ERROR_STOP=1','-h',host,'-p','5432','-U','guuu','-d','guuu'],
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
const authors=[a,b].map(({device,publicKey})=>[device,publicKey])
const ring=async()=>new Map([[1,await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])]])
const keys=await ring(), commentKeys=await ring()
const text='Essai privé 86728', remark='Commentaire privé 97597'
const privateValues=[a.token,b.token,text,remark,'PRIVATE KEY']
function confidential(value) {
  for(const sample of privateValues) assert.ok(!value.includes(sample),'Fuite dans une trame ou dans les traces')
}
let origin
async function withServer(run) {
  const child=spawn(process.argv[2],[],{stdio:['ignore','pipe','pipe']})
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
const client=user=>teamClient({...user,keys,commentKeys,authors,request})
const pull={...scope,device:a.device,generation:1,epoch:1,channel:'text',after:0}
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
})
await withServer(async()=>{
  const fresh=client(a)
  try{
    cursors.length=0
    await fresh.sync()
    await fresh.syncComments()
    assert.deepEqual(cursors,[['text',0],['text',1],['comment',0],['comment',1]])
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
})
console.log('HTTP Axum · client portable, commentaires, signatures, isolation, retrait et expiration vérifiés')
