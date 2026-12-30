import test from 'node:test'
import assert from 'node:assert/strict'
import {request} from 'node:http'
import {generateKeyPairSync,randomBytes} from 'node:crypto'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {startRelay} from './relay.mjs'
import {signMessage} from './signatures.mjs'
import {seal} from '../../portable/crypto.js'

const scope={org:'lab',space:'espace',doc:'doc'}
const random=()=>randomBytes(32).toString('hex')
const context=({device},epoch=1)=>({...scope,device,generation:1,epoch})
const query=(user,epoch)=>({...context(user,epoch),channel:'text',after:0})
const marker='DONNEE-FICTIVE-NE-PAS-CONSERVER'

function user(role){
  return {...scope,device:random(),role,token:random(),...generateKeyPairSync('ed25519',{
    publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}
  })}
}
async function message(user,channel='text',epoch=1){
  const body={...context(user,epoch),channel,operation:random(),v:1}
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt'])
  const encrypted=await seal(key,new TextEncoder().encode(marker),'lab')
  body.cipher=Buffer.from(encrypted).toString('base64')
  return {...body,signature:signMessage(body,user.privateKey)}
}

async function lab(t,...users){
  const directory=await mkdtemp(join(tmpdir(),'team-permissions-'))
  const file=join(directory,'lab.sqlite')
  let relay
  t.after(async()=>{
    if(relay) await relay.close()
    const bytes=await readFile(file)
    await rm(directory,{recursive:true,force:true})
    for(const needle of [marker,...users.flatMap(u=>[u.token,u.privateKey])])
      assert.equal(bytes.includes(needle),false)
  })
  async function restart(seeds=[],restored=false){
    if(relay) await relay.close()
    relay=await startRelay(file,seeds.map(({privateKey,...seed})=>seed),restored)
  }
  await restart(users)
  async function post(route,user,body,status,headers={}){
    const payload=typeof body==='string'?body:JSON.stringify(body)
    const response=await new Promise((resolve,reject)=>{
      const req=request(relay.url+'/'+route,{method:'POST',agent:false,headers:{
        'Content-Type':'application/json',Authorization:'Bearer '+user.token,...headers
      }},resolve)
      req.on('error',reject)
      req.end(payload)
    })
    let raw=''
    for await(const chunk of response) raw+=chunk
    assert.equal(response.statusCode,status)
    assert.equal(response.headers['cache-control'],'no-store')
    assert.equal(response.headers['access-control-allow-origin'],undefined)
    assert.ok(!raw.includes(marker) && !raw.includes(user.token))
    const result=JSON.parse(raw)
    if(status!==200) assert.deepEqual(result,{error:status})
    return result
  }
  return {post,restart}
}

test('Relais local réservé au client de test, refus Origin et Host',async t=>{
  const editor=user('editor')
  const {post}=await lab(t,editor)
  for(const headers of [{Origin:'https://example.invalid'},{Origin:'null'},{Origin:''},{Host:'example.invalid'}])
    await post('pull',editor,query(editor),403,headers)
  await post('pull',editor,query(editor),415,{'Content-Type':'text/plain'})
  await post('pull',editor,query(editor),200)
})

test('Refus des champs en clair et des clés JSON en double avant attribution de séquence',async t=>{
  const editor=user('editor')
  const {post}=await lab(t,editor)
  const body=await message(editor)
  for(const field of ['title','text','cursor','token','privateKey','__proto__'])
    await post('append',editor,{...body,[field]:marker},400)
  const duplicate=JSON.stringify(body).replace('{','{"\\u0063ipher":"'+marker+'",')
  await post('append',editor,duplicate,400)
  await post('pull',editor,{...query(editor),title:marker},400)
  assert.deepEqual(await post('pull',editor,query(editor),200),{messages:[]})
  assert.deepEqual(await post('append',editor,body,200),{seq:1})
  assert.deepEqual(await post('pull',editor,query(editor),200),{messages:[{...body,seq:1}]})
})

test('Canaux et droits contrôlés même en cas de rejeu après retrait',async t=>{
  const admin=user('admin'), editor=user('editor'), reader=user('reader'), commenter=user('commenter')
  const {post,restart}=await lab(t,admin,editor,reader,commenter)
  await post('append',reader,await message(reader),403)
  await post('append',commenter,await message(commenter),403)
  await post('append',commenter,await message(commenter,'comment'),200)
  const old=await message(editor)
  await post('append',editor,old,200)
  await post('revoke',editor,{...context(editor),target:reader.device},403)
  await post('revoke',admin,{...context(admin),target:editor.device},200)
  await post('append',editor,old,403)
  await post('append',admin,await message(admin),409)
  await post('rotate',admin,context(admin),200)
  await restart()
  await post('append',editor,await message(editor,'text',2),403)
  await post('pull',editor,query(editor,2),403)
  assert.deepEqual(await post('append',admin,await message(admin,'text',2),200),{seq:2})
})

test('Quarantaine persistante, même si le démarrage fournit des identités',async t=>{
  const admin=user('admin')
  const {post,restart}=await lab(t,admin)
  await post('append',admin,await message(admin),200)
  await restart([admin],true)
  await post('pull',admin,query(admin),409)
  await post('rotate',admin,context(admin),409)
  await restart()
  await post('append',admin,await message(admin),409)
})
