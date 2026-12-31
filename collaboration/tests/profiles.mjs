// Synthetic issuer only. No discovery, real accounts or persistent credentials.
import assert from 'node:assert/strict'
import {createHash,createPublicKey,generateKeyPairSync,randomBytes,sign} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {mkdirSync,readFileSync,realpathSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'

const devices=['alice','bob','reader','admin']
const identities=[...devices,'guest']
const random=()=>randomBytes(32).toString('hex')
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
const client='guuu-pilot'

function provision(host,keys,issuer,fixtures){
  const stage=host+'/provision'
  const sql=input=>{
    const proc=spawnSync('psql',['-X','-w','-At','-v','ON_ERROR_STOP=1','-h',host,'-p','5432','-U','guuu','-d','guuu'],
      {input,encoding:'utf8',timeout:10000})
    assert.equal(proc.status,0,'Provisionnement PostgreSQL impossible')
    return proc.stdout.trim()
  }
  assert.match(host,/^\/tmp\/guuu-pg-[a-zA-Z0-9]{9}$/)
  assert.equal(realpathSync(host),host)
  assert.equal(statSync(host).uid,process.getuid())
  assert.equal(statSync(host).mode & 0o777,0o700)
  assert.equal(process.env.PGDATA,host+'/data')
  assert.equal(sql("SELECT current_setting('data_directory'),current_setting('listen_addresses'),inet_server_addr() IS NULL"),host+'/data||t')
  mkdirSync(keys,{mode:0o700})
  const created=spawnSync(process.execPath,[fileURLToPath(new URL('../../tests/team/browser-kits.mjs',import.meta.url)),'--selective',stage],
    {stdio:'ignore',timeout:10000})
  assert.equal(created.status,0,'Kits indisponibles')
  try{
    const statements=["BEGIN","INSERT INTO organizations VALUES ('atelier')","INSERT INTO spaces(org,space) VALUES ('atelier','essai')"]
    // Membership and the signing identity belong to the space. Every document
    // has separate channel keys and a login key for each enrolled device.
    function document(space,documentSlot,dir){
      const doc=random()
      const ring=()=>[[1,randomBytes(32).toString('base64')]]
      statements.push(`INSERT INTO documents(org,space,doc,scoped_login,document_slot) VALUES ('atelier','${space}','${doc}',true,${documentSlot})`)
      return {dir,space,doc,documentSlot,keys:ring(),commentKeys:ring(),presenceKeys:ring()}
    }
    const documents=[1,2,3,4].map(slot=>document('essai',slot,keys))
    for(const kind of fixtures){
      const dir=keys+'/'+kind
      mkdirSync(dir,{mode:0o700})
      const space='s_'+randomBytes(16).toString('hex')
      statements.push(`INSERT INTO spaces(org,space) VALUES ('atelier','${space}')`)
      documents.push(document(space,1,dir))
    }
    // Enrol an identity only. Never copy the generator's temporary channel
    // keys or relay token to the guest identity file.
    const {org,space,device,privateKey,publicKey}=JSON.parse(readFileSync(stage+'/guest-identity.json','utf8'))
    assert(org==='atelier' && space==='essai' && device==='guest')
    const guest=createPublicKey(publicKey)
    assert.equal(guest.asymmetricKeyType,'ed25519')
    statements.push(
      `INSERT INTO devices(org,device,subject,public_key) VALUES ('atelier','guest','u_guest',decode('${Buffer.from(guest.export({format:'jwk'}).x,'base64url').toString('hex')}','hex'))`,
      `INSERT INTO oidc_identities(issuer,sub,org,subject) VALUES ('${issuer}','guest','atelier','u_guest')`)
    writeFileSync(keys+'/guest-identity.json',JSON.stringify({org,space,device,privateKey}),{flag:'wx',mode:0o600})
    for(const device of devices){
      const name=device+'-1.json'
      const kit=JSON.parse(readFileSync(stage+'/'+name,'utf8'))
      delete kit.token
      delete kit.selective
      kit.activeDevices=devices
      assert(kit.org==='atelier' && kit.space==='essai' && kit.device===device && /^[a-f0-9]{64}$/.test(kit.doc))
      const role=['admin','reader'].includes(device)?device:'editor'
      assert.equal(kit.role,role)
      const key=createPublicKey(new Map(kit.authors).get(device)).export({format:'jwk'})
      const hex=Buffer.from(key.x,'base64url').toString('hex')
      statements.push(
        `INSERT INTO devices(org,device,subject,public_key) VALUES ('atelier','${device}','u_${device}',decode('${hex}','hex'))`,
        `INSERT INTO members(org,space,device,role) VALUES ('atelier','essai','${device}','${role}')`,
        `INSERT INTO oidc_identities(issuer,sub,org,subject) VALUES ('${issuer}','${device}','atelier','u_${device}')`)
      for(const {dir,...scope} of documents){
        const {space,doc,documentSlot}=scope
        if(space!=='essai') statements.push(`INSERT INTO members(org,space,device,role) VALUES ('atelier','${space}','${device}','${role}')`)
        const login=generateKeyPairSync('ed25519')
        const loginPrivateKey=login.privateKey.export({format:'pem',type:'pkcs8'})
        const publicHex=Buffer.from(login.publicKey.export({format:'jwk'}).x,'base64url').toString('hex')
        statements.push(`INSERT INTO document_logins(org,space,doc,device,public_key)
          VALUES ('atelier','${space}','${doc}','${device}',decode('${publicHex}','hex'))`)
        const prefix=documentSlot===1?'':'doc-'+documentSlot+'-'
        writeFileSync(dir+'/'+prefix+name,JSON.stringify({...kit,...scope,loginPrivateKey}),{flag:'wx',mode:0o600})
      }
    }
    sql([...statements,'COMMIT'].join(';')+';')
  }finally{rmSync(stage,{recursive:true})}
}

export async function profiles(structured=false,empty=false){
  const signer=generateKeyPairSync('rsa',{modulusLength:2048})
  const jwks={keys:[{...signer.publicKey.export({format:'jwk'}),kid:'local',use:'sig',alg:'RS256'}]}
  const codes=new Map()
  let issuer,redirect
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','strict-origin')
    try{
      assert(redirect && 'http://'+req.headers.host===issuer)
      const url=new URL(req.url,issuer)
      if(req.method==='GET' && url.pathname==='/authorize'){
        const q=Object.fromEntries(url.searchParams)
        assert(q.client_id===client && q.redirect_uri===redirect && q.response_type==='code')
        assert(q.acr_values==='urn:guuu:mfa' && q.max_age==='120' && q.response_mode==='form_post')
        assert(q.scope.split(' ').includes('openid') && q.code_challenge_method==='S256')
        assert(/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge))
        assert([q.state,q.nonce].every(v=>v && /^[A-Za-z0-9_-]{20,128}$/.test(v)))
        for(const [code,row] of codes)if(row.expires<=Date.now())codes.delete(code)
        assert(codes.size+identities.length<=128)
        const buttons=identities.map(sub=>{
          const code=random()
          codes.set(code,{sub,nonce:q.nonce,challenge:q.code_challenge,expires:Date.now()+120000})
          return `<button id="${sub}" type="submit" name="code" value="${code}">${sub}</button>`
        }).join(' ')
        res.setHeader('Content-Security-Policy',`default-src 'none'; form-action ${redirect}; frame-ancestors 'none'`)
        res.writeHead(200,{'content-type':'text/html; charset=utf-8'})
        return res.end(`<!doctype html><html lang="fr"><title>Identification locale</title><h1>Choisir un profil de test</h1><p>Authentification multifacteur simulée</p><form method="post" action="${redirect}"><input type="hidden" name="state" value="${q.state}">${buttons}</form></html>`)
      }
      if(req.method!=='POST'||req.url!=='/token')return res.writeHead(404).end()
      let data=''
      for await(const chunk of req){data+=chunk;assert(data.length<=4096)}
      const q=Object.fromEntries(new URLSearchParams(data))
      const ticket=codes.get(q.code)
      assert(ticket && codes.delete(q.code) && ticket.expires>Date.now())
      // Discard unused alternatives of this chooser only, leaving parallel
      // logins with their own nonce untouched.
      for(const [code,other] of codes)if(other.nonce===ticket.nonce)codes.delete(code)
      assert(q.client_id===client && q.grant_type==='authorization_code' && q.redirect_uri===redirect)
      assert(/^[a-zA-Z0-9._~-]{43,128}$/.test(q.code_verifier))
      assert(createHash('sha256').update(q.code_verifier).digest('base64url')===ticket.challenge)
      const now=Math.floor(Date.now()/1000)
      const claims={iss:issuer,sub:ticket.sub,aud:client,nonce:ticket.nonce,iat:now,exp:now+90,auth_time:now,
        amr:['pwd','otp'],acr:'urn:guuu:mfa'}
      const body=encode({alg:'RS256',kid:'local',typ:'JWT'})+'.'+encode(claims)
      const id_token=body+'.'+sign('RSA-SHA256',Buffer.from(body),signer.privateKey).toString('base64url')
      res.setHeader('content-type','application/json')
      res.end(JSON.stringify({token_type:'Bearer',expires_in:90,access_token:random(),id_token}))
    }catch{res.writeHead(400).end()}
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  issuer='http://127.0.0.1:'+server.address().port
  const keys=process.env.PGHOST+'/profile-kits'
  try{
    if(empty)mkdirSync(keys,{mode:0o700})
    else provision(process.env.PGHOST,keys,issuer,structured?['rich','project','pdf','transfer-text','transfer-rich']:[])
  }catch(error){server.close();throw error}
  return {issuer,jwks,keys,bind(url){
    assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(url))
    codes.clear()
    redirect=url+'/login/callback'
  },async close(){
    codes.clear()
    const closed=once(server,'close')
    server.close()
    server.closeAllConnections()
    await closed
    rmSync(keys,{recursive:true,force:true})
  }}
}
