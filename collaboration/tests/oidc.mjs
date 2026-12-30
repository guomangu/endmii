// Local synthetic issuer and two real browser profiles. Nothing is recorded to disk.
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto'
import {once} from 'node:events'
import {realpathSync,statSync} from 'node:fs'
import {createServer} from 'node:http'
import {createInterface} from 'node:readline'
import {createRequire} from 'node:module'

const {chromium}=createRequire(new URL('../../tests/browser/package.json',import.meta.url))('playwright')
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

const rsa=()=>generateKeyPairSync('rsa',{modulusLength:2048})
const signer=rsa(),unknown=rsa()
const jwks={keys:[{...signer.publicKey.export({format:'jwk'}),kid:'local',use:'sig',alg:'RS256'}]}
const client='guuu-pilot'
const codes=new Map(),seen=new Set(),privateValues=new Set(),urls=[]
const random=()=>randomBytes(32).toString('hex')
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
let relay,scenario,exchanges=0,issuerFault=false
function token({nonce,test}){
  const now=Math.floor(Date.now()/1000)
  const fault={
    issuer:{iss:issuer+'/other'},audience:{aud:'other'},multiple:{aud:[client,'other']},
    azp:{azp:'elsewhere'},nonce:{nonce:random()},expired:{auth_time:now-100,iat:now-100,exp:now-10},future:{iat:now+3600,exp:now+3690},
    stale:{auth_time:now-3600},long:{exp:now+3600},acr:{acr:'password'},amr:{amr:['pwd']},
    subject:{sub:'unmapped'}
  }[test]
  const claims={iss:issuer,sub:'demo',aud:client,iat:now,exp:now+90,auth_time:now,nonce,
    amr:['pwd','otp'],acr:'urn:guuu:mfa',...fault}
  const body=encode({alg:'RS256',kid:'local',typ:'JWT'})+'.'+encode(claims)
  const signed=body+'.'+sign('RSA-SHA256',Buffer.from(body),(test==='signature'?unknown:signer).privateKey).toString('base64url')
  privateValues.add(signed)
  return signed
}
const provider=createServer(async(req,res)=>{
  try{
    assert.equal('cookie' in req.headers,false)
    const url=new URL(req.url,issuer)
    if(url.pathname==='/favicon.ico')return res.writeHead(204).end()
    if(req.method==='GET' && url.pathname==='/authorize'){
      const q=Object.fromEntries(url.searchParams)
      assert.equal(q.client_id,client)
      assert.equal(q.redirect_uri,relay+'/login/callback')
      assert.equal(q.response_type,'code')
      assert.equal(q.acr_values,'urn:guuu:mfa')
      assert.equal(q.max_age,'120')
      assert.equal(q.response_mode,'form_post')
      assert(q.scope.split(' ').includes('openid'))
      assert.equal(q.code_challenge_method,'S256')
      assert(!q.code_verifier && /^[A-Za-z0-9_-]{43}$/.test(q.code_challenge))
      for(const v of [q.state,q.nonce,q.code_challenge]){
        assert(/^[A-Za-z0-9_-]{20,}$/.test(v) && !seen.has(v))
        seen.add(v)
      }
      const code=random(),state=scenario==='state'?random():q.state
      codes.set(code,{nonce:q.nonce,challenge:q.code_challenge,test:scenario})
      privateValues.add(code)
      res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'})
      return res.end(`<form method="post" action="${q.redirect_uri}"><input type="hidden" name="code" value="${code}"><input type="hidden" name="state" value="${state}"></form><script>document.forms[0].submit()</script>`)
    }
    if(req.method!=='POST'||req.url!=='/token')return res.writeHead(404).end()
    let body=''
    for await(const chunk of req){body+=chunk;assert(body.length<=4096)}
    const q=Object.fromEntries(new URLSearchParams(body))
    assert.equal(q.client_id,client)
    assert.equal(q.grant_type,'authorization_code')
    assert.equal(q.redirect_uri,relay+'/login/callback')
    const issued=codes.get(q.code)
    assert(issued && codes.delete(q.code))
    assert(/^[a-zA-Z0-9._~-]{43,128}$/.test(q.code_verifier))
    privateValues.add(q.code_verifier)
    assert(createHash('sha256').update(q.code_verifier).digest('base64url')===issued.challenge)
    exchanges++
    res.setHeader('content-type','application/json')
    if(issued.test==='pkce')return res.writeHead(400).end('{"error":"invalid_grant"}')
    const access=random()
    privateValues.add(access)
    res.end(JSON.stringify({token_type:'Bearer',expires_in:90,access_token:access,id_token:token(issued)}))
  }catch{
    issuerFault=true
    res.writeHead(400).end()
  }
})
provider.listen(0,'127.0.0.1')
await once(provider,'listening')
const issuer='http://127.0.0.1:'+provider.address().port
const scope={org:'oidcteam',space:'shared',doc:'note',device:'alpha'}
const pull={...scope,generation:1,epoch:1,after:0,channel:'text'}
async function profile(browser){
  const ctx=await browser.newContext()
  ctx.on('request',r=>urls.push(r.url()))
  const page=await ctx.newPage()
  await page.goto(relay+'/login/')
  const pub=await page.evaluate(async()=>{
    const pair=await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])
    globalThis.deviceKey=pair.privateKey
    return new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)).toHex()
  })
  assert.match(pub,/^[0-9a-f]{64}$/)
  return {ctx,page,pub}
}
async function post({page},path,body,bearer){
  return page.evaluate(async({path,body,bearer})=>{
    const headers={'content-type':'application/json'}
    if(bearer)headers.authorization='Bearer '+bearer
    const response=await fetch(path,{method:'POST',body:JSON.stringify(body),headers})
    if(response.status===204)return {status:204,cache:response.headers.get('cache-control'),empty:(await response.text())===''}
    return {status:response.status,...(response.ok?await response.json():{})}
  },{path,body,bearer})
}
async function login(user,test='valid',navigate=user){
  scenario=test
  const {url,status}=await post(user,'/login/start',{})
  assert.equal(status,200)
  assert(new URL(url).origin===issuer)
  const cookies=await user.ctx.cookies(relay+'/login/callback')
  assert(cookies.some(c=>c.httpOnly && c.sameSite==='Strict' && c.path==='/login/'))
  for(const c of cookies)privateValues.add(c.value)
  const tab=await navigate.ctx.newPage()
  const before=exchanges
  try{
    const callback=tab.waitForResponse(r=>r.url()===relay+'/login/callback',{timeout:6000})
    const [response]=await Promise.all([callback,tab.goto(url,{waitUntil:'commit'})])
    assert(!issuerFault)
    const noExchange=['state','browser'].includes(test)
    assert.equal(exchanges-before,noExchange?0:1)
    if(!['valid','subject'].includes(test)){
      assert.equal(response.status(),403)
      return
    }
    assert.equal(response.status(),200)
    const {challenge}=await response.json()
    assert(/^[0-9a-f]{64}$/.test(challenge))
    privateValues.add(challenge)
    return challenge
  }finally{await tab.close()}
}
async function proof(user,challenge,fields=scope){
  const signature=await user.page.evaluate(async payload=>{
    const data=new TextEncoder().encode(JSON.stringify(payload))
    return new Uint8Array(await crypto.subtle.sign('Ed25519',globalThis.deviceKey,data)).toBase64()
  },['GUUU-login-v1',issuer,fields.org,fields.space,fields.doc,fields.device,challenge])
  return {...fields,challenge,signature}
}
const finish=(user,body)=>post(user,'/login/finish',body)
async function exercise(browser){
  const a=await profile(browser),b=await profile(browser)
  sql(`INSERT INTO organizations VALUES ('oidcteam'),('oidcother');
    INSERT INTO spaces(org,space) VALUES ('oidcteam','shared'),('oidcother','shared');
    INSERT INTO documents(org,space,doc) VALUES ('oidcteam','shared','note'),('oidcother','shared','note');
    INSERT INTO devices(org,device,subject,public_key)
      SELECT org,'alpha','user_alpha',decode('${a.pub}','hex') FROM organizations WHERE org IN ('oidcteam','oidcother');
    INSERT INTO members(org,space,device,role)
      SELECT org,'shared','alpha','reader' FROM organizations WHERE org IN ('oidcteam','oidcother');
    INSERT INTO oidc_identities(issuer,sub,org,subject) VALUES ('${issuer}','demo','oidcteam','user_alpha');`)
  for(const test of ['state','nonce','signature','issuer','audience','multiple','azp','expired','future','long','stale','acr','amr','pkce'])await login(a,test)
  await login(a,'browser',b)
  const unmapped=await login(a,'subject')
  assert.equal((await finish(a,await proof(a,unmapped))).status,403)
  const elevated=await proof(a,await login(a))
  scenario='role'
  assert.equal((await finish(a,{...elevated,role:'admin'})).status,400)
  const challenge=await login(a)
  scenario='wrong key'
  assert.equal((await finish(a,await proof(b,challenge))).status,403)
  const other=await proof(a,await login(a),{...scope,org:'oidcother'})
  scenario='wrong org'
  assert.equal((await finish(a,other)).status,403)
  const body=await proof(a,await login(a))
  scenario='wrong browser'
  assert.equal((await finish(b,body)).status,403)
  assert.equal(sql("SELECT count(*) FROM sessions WHERE org IN ('oidcteam','oidcother')"),'0')
  const extra=await proof(a,await login(a))
  scenario='undeclared role'
  assert.equal((await finish(a,{...extra,role:'admin'})).status,400)
  assert.equal((await finish(a,extra)).status,403)
  // Isolate freshness from revocation. The member, signing key, and document
  // stay unchanged while an administrative barrier opens and closes.
  const beforeRotation=await proof(a,await login(a))
  sql("UPDATE spaces SET rotation_pending=true WHERE org='oidcteam'")
  const duringRotation=await proof(a,await login(b))
  sql("UPDATE spaces SET rotation_pending=false WHERE org='oidcteam'")
  scenario='rotation barrier'
  assert.equal((await finish(a,beforeRotation)).status,403)
  assert.equal((await finish(b,duringRotation)).status,403)
  assert.equal(sql("SELECT count(*) FROM sessions WHERE org='oidcteam'"),'0')
  // A valid device signature alone must not open a dedicated document,
  // even if its login key was omitted or misconfigured by the provisioner.
  const dedicated={...scope,doc:'scoped'}
  sql("INSERT INTO documents(org,space,doc,scoped_login,document_slot) VALUES ('oidcteam','shared','scoped',true,1)")
  const attempt=async()=>finish(a,await proof(a,await login(a),dedicated))
  assert.equal((await attempt()).status,403)
  sql("INSERT INTO document_logins SELECT org,'shared','scoped',device,public_key FROM devices WHERE org='oidcteam' AND device='alpha'")
  assert.equal((await attempt()).status,403)
  assert.equal(sql("SELECT count(*) FROM sessions WHERE org='oidcteam'"),'0')
  const good=await proof(a,await login(a))
  scenario='single use'
  const [x,y]=await Promise.all([finish(a,good),finish(a,good)])
  assert.deepEqual([x.status,y.status].sort(),[200,403])
  const session=x.token||y.token
  assert(/^[a-f0-9]{64}$/.test(session))
  privateValues.add(session)
  assert.equal((await post(a,'/pull',pull,session)).status,200)
  assert.equal((await post(a,'/pull',{...pull,org:'oidcother'},session)).status,401)
  assert.equal(sql("SELECT count(*) FROM sessions WHERE org='oidcteam' AND subject='user_alpha'"),'1')
  assert.equal(sql("SELECT expires_at-issued_at=interval '5 minutes' FROM sessions WHERE org='oidcteam'"),'t')
  const {expiresAt}=x.token?x:y
  assert(Number.isSafeInteger(expiresAt))
  assert.equal(Number(sql("SELECT floor(extract(epoch FROM expires_at)*1000) FROM sessions WHERE org='oidcteam'")),expiresAt)
  const parallel=await finish(a,await proof(a,await login(a)))
  scenario='targeted logout'
  assert.equal(parallel.status,200)
  assert(parallel.token && parallel.token!==session)
  privateValues.add(parallel.token)
  assert.equal(sql("SELECT count(*) FROM sessions WHERE org='oidcteam'"),'2')
  assert.equal((await post(a,'/logout',{})).status,401)
  assert.equal((await post(a,'/logout',{},'invalid')).status,401)
  assert.equal((await post(a,'/logout',{device:'alpha'},parallel.token)).status,400)
  assert.equal((await post(a,'/pull',pull,parallel.token)).status,200)
  const logout=token=>post(a,'/logout',{},token)
  const closed={status:204,cache:'no-store',empty:true}
  for(const reply of await Promise.all([logout(parallel.token),logout(parallel.token)]))
    assert.deepEqual(reply,closed)
  assert.deepEqual(await logout(parallel.token),closed)
  assert.equal((await post(a,'/pull',pull,parallel.token)).status,401)
  assert.equal((await post(a,'/pull',pull,session)).status,200)
  assert.equal(sql("SELECT count(*) FROM sessions WHERE org='oidcteam'"),'1')
  scenario='session expiry'
  sql("UPDATE sessions SET issued_at=clock_timestamp()-interval '6 minutes',expires_at=clock_timestamp()-interval '1 minute' WHERE org='oidcteam'")
  assert.equal((await post(a,'/pull',pull,session)).status,401)
  assert.deepEqual(await logout(session),closed)
  const renewed=await finish(a,await proof(a,await login(a)))
  assert.equal(renewed.status,200)
  privateValues.add(renewed.token)
  assert.equal((await post(a,'/pull',pull,renewed.token)).status,200)
  const stale=await proof(a,await login(a))
  scenario='revocation'
  sql("UPDATE members SET revoked=true WHERE org='oidcteam' AND device='alpha'")
  assert.equal((await finish(a,stale)).status,403)
  assert.equal((await post(a,'/pull',pull,renewed.token)).status,403)
}
const child=spawn(process.argv[2],[],{stdio:['ignore','pipe','pipe'],env:{...process.env,
  GUUU_OIDC_ISSUER:issuer,GUUU_OIDC_JWKS:JSON.stringify(jwks)}})
const closed=once(child,'close')
let logs='',browser
for(const pipe of [child.stdout,child.stderr])pipe.on('data',chunk=>{logs+=chunk})
try{
  const lines=createInterface({input:child.stdout})
  ;[relay]=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(10000)}),closed.then(()=>{throw Error('Relais arrêté')})])
  assert.match(relay,/^http:\/\/127\.0\.0\.1:\d+$/)
  browser=await chromium.launch()
  await exercise(browser)
  assert(!issuerFault)
} catch(error){
  // Never print callback bodies, URLs, cookies, signatures or tokens on failure.
  const line=error.stack?.match(/oidc\.mjs:(\d+)/)?.[1]
  throw Error(`Échec du parcours OIDC (${scenario||'initialisation'}, ligne ${line||'?'})`)
} finally{
  await browser?.close()
  child.kill('SIGTERM')
  const timer=setTimeout(()=>child.kill('SIGKILL'),3000)
  try{await closed}finally{clearTimeout(timer)}
  provider.close()
  provider.closeAllConnections()
  for(const value of privateValues)assert(!logs.includes(value)&&!urls.some(url=>url.includes(value)),'Secret dans une URL ou une trace')
}
console.log('Chromium OIDC · PKCE S256, MFA, profil, signature, portée, usage unique, déconnexion ciblée et révocation vérifiés')
