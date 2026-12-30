import test from 'node:test'
import assert from 'node:assert/strict'
import {request} from 'node:http'
import {generateKeyPairSync,randomBytes,createHash} from 'node:crypto'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {startRelay} from './relay.mjs'
import {openStore} from './store.mjs'
import {signAcceptance,signMessage,signSnapshot} from './signatures.mjs'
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
async function message(user,channel='text',epoch=1,v=1){
  const body={...context(user,epoch),channel,operation:random(),v}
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
    if(Array.isArray(status)) assert.ok(status.includes(response.statusCode))
    else assert.equal(response.statusCode,status)
    assert.equal(response.headers['cache-control'],'no-store')
    assert.equal(response.headers['access-control-allow-origin'],undefined)
    assert.ok(!raw.includes(marker) && !raw.includes(user.token))
    const result=JSON.parse(raw)
    if(response.statusCode!==200) assert.deepEqual(result,{error:response.statusCode})
    return result
  }
  async function disk(){
    const files=(await readdir(directory)).sort()
    return Promise.all(files.map(async name=>[name,createHash('sha256').update(await readFile(join(directory,name))).digest('hex')]))
  }
  return {post,restart,disk}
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

test('Initialisation signée réservée au texte et aux auteurs habilités',async t=>{
  const admin=user('admin'),editor=user('editor'),reader=user('reader'),commenter=user('commenter')
  const {post}=await lab(t,admin,editor,reader,commenter)
  const body=await message(editor,'text',1,2)
  for(const member of [reader,commenter]) await post('initialize',member,await message(member,'text',1,2),403)
  await post('initialize',editor,await message(editor,'comment',1,2),400)
  await post('initialize',editor,await message(editor),400)
  await post('append',editor,body,400)
  await post('initialize',editor,{...body,name:marker},400)
  await post('initialize',editor,{...body,signature:signMessage(body,admin.privateKey)},403)
  await post('initialize',editor,{...body,signature:signMessage({...body,v:1},editor.privateKey)},403)
  assert.deepEqual(await post('pull',editor,query(editor),200),{messages:[]})
  await post('append',commenter,await message(commenter,'comment'),200)
  await post('initialize',editor,body,409)
})

test('Une seule initialisation concurrente, rejeu exact après reprise et refus après retrait',async t=>{
  const admin=user('admin'),editor=user('editor')
  const {post,restart}=await lab(t,admin,editor)
  const authors=[admin,editor]
  const proposals=await Promise.all(authors.map(member=>message(member,'text',1,2)))
  const results=await Promise.all(authors.map((member,i)=>post('initialize',member,proposals[i],[200,409])))
  const index=results.findIndex(row=>row.seq===1)
  assert.notEqual(index,-1)
  assert.deepEqual(results[1-index],{error:409})
  const author=authors[index],body=proposals[index]
  const more=await message(admin)
  assert.deepEqual(await post('append',admin,more,200),{seq:2})
  await restart()
  assert.deepEqual(await post('initialize',author,body,200),{seq:1})
  await post('initialize',author,{...body,signature:more.signature},403)
  const changed={...body,cipher:more.cipher}
  await post('initialize',author,{...changed,signature:signMessage(changed,author.privateKey)},409)
  const downgrade={...body,v:1}
  await post('append',author,{...downgrade,signature:signMessage(downgrade,author.privateKey)},409)
  assert.deepEqual((await post('pull',editor,query(editor),200)).messages,[{...body,seq:1},{...more,seq:2}])
  await post('revoke',admin,{...context(admin),target:editor.device},200)
  await post('initialize',editor,proposals[1],403)
  await post('initialize',admin,proposals[0],409)
})

test('Lecture des deux canaux, commentaire signé seul et retrait durable du commentateur',async t=>{
  const admin=user('admin'),editor=user('editor'),reader=user('reader'),commenter=user('commenter')
  const {post,restart}=await lab(t,admin,editor,reader,commenter)
  const text=await message(editor)
  const note=await message(commenter,'comment')
  await post('append',editor,text,200)
  await post('append',commenter,note,200)
  await post('append',commenter,{...note,channel:'text'},403)
  await post('append',commenter,await message(commenter,'text'),403)
  await post('append',reader,await message(reader,'comment'),403)
  await post('append',reader,await message(reader,'text'),403)
  await restart()
  for(const member of [reader,commenter]){
    assert.deepEqual((await post('pull',member,query(member),200)).messages,[{...text,seq:1}])
    assert.deepEqual((await post('pull',member,{...query(member),channel:'comment'},200)).messages,[{...note,seq:1}])
  }
  await post('revoke',admin,{...context(admin),target:commenter.device},200)
  await post('rotate',admin,context(admin),200)
  await restart()
  await post('append',commenter,await message(commenter,'comment',2),403)
  await post('pull',commenter,{...query(commenter,2),channel:'comment'},403)
  await post('pull',commenter,query(commenter,2),403)
  assert.deepEqual((await post('pull',reader,{...query(reader,2),channel:'comment'},200)).messages,[{...note,seq:1}])
})

test('Présence signée éphémère, départ, expiration et révocation',async t=>{
  const admin=user('admin'),reader=user('reader'),editor=user('editor'),commenter=user('commenter')
  const {post,restart,disk}=await lab(t,admin,reader,editor,commenter)
  const before=await disk()
  const now=Date.now()-1000
  function heartbeat(member,time,cipher=randomBytes(48).toString('base64'),epoch=1){
    const body={...context(member,epoch),operation:String(time),v:1,channel:'presence',cipher}
    return {...body,signature:signMessage(body,member.privateKey)}
  }
  const first=heartbeat(reader,now)
  await post('presence',reader,{...first,signature:signMessage(first,admin.privateKey)},403)
  await post('presence',reader,{...first,text:marker},400)
  await post('presence',reader,heartbeat(reader,now-6000),400)
  await post('presence',reader,heartbeat(reader,now+60000),400)
  await post('presence',reader,heartbeat(reader,now,'A'.repeat(516)),400)
  await post('presence',reader,heartbeat(reader,now,'abc'),400)
  assert.deepEqual(await post('presence',reader,first,200),{messages:[]})
  await post('presence',reader,first,400)
  const second=heartbeat(commenter,now)
  assert.deepEqual(await post('presence',commenter,second,200),{messages:[first]})
  await post('presence',reader,heartbeat(reader,now+1,'leave'),200)
  await post('presence',reader,first,400)
  assert.deepEqual(await post('presence',editor,heartbeat(editor,now),200),{messages:[second]})
  assert.deepEqual(await disk(),before)
  await restart()
  assert.deepEqual(await post('presence',admin,heartbeat(admin,now),200),{messages:[]})
  await post('revoke',admin,{...context(admin),target:reader.device},200)
  await post('presence',reader,first,403)
  await post('presence',editor,heartbeat(editor,now+2),409)
  await post('rotate',admin,context(admin),200)
  assert.deepEqual(await post('presence',editor,heartbeat(editor,now+3,undefined,2),200),{messages:[]})
  await restart([],true)
  await post('presence',editor,heartbeat(editor,now+4,undefined,2),409)
})

test('Invitations limitées, expiration sans blocage et preuve de la clé du destinataire',t=>{
  const store=openStore(':memory:')
  t.after(()=>store.close())
  const admin=user('admin'),guest=user('commenter')
  const {privateKey,...seed}=admin
  store.seed(seed)
  const subject='Camille-test'
  const invitation={...context(admin),target:guest.device,subject,role:guest.role,publicKey:guest.publicKey,inviteId:random()}
  assert.throws(()=>store.invite(admin.token,{...invitation,role:'admin'}),{status:403})
  const now=Date.now()
  t.mock.method(Date,'now',()=>now)
  store.invite(admin.token,invitation)
  const accept=key=>{
    const body={...context(guest),subject,inviteId:invitation.inviteId}
    return store.accept(guest.token,{...body,proof:signAcceptance(body,guest.token,key)})
  }
  assert.throws(()=>accept(privateKey),{status:403})
  Date.now.mock.mockImplementation(()=>now+15*60*1000)
  assert.throws(()=>accept(guest.privateKey),{status:403})
  invitation.inviteId=random()
  store.invite(admin.token,invitation)
  assert.deepEqual(accept(guest.privateKey),{ok:true})
  assert.throws(()=>accept(guest.privateKey),{status:403})
  for(let i=2;i<128;i++){
    const inviteId=random()
    store.invite(admin.token,{...invitation,target:random(),publicKey:user('commenter').publicKey,inviteId})
    store.cancel(admin.token,{...context(admin),inviteId})
  }
  assert.throws(()=>store.invite(admin.token,{...invitation,inviteId:random()}),{status:507})
})

test('Rotation sélective locale après retrait unique, annuaire restreint et quarantaine',async t=>{
  const {browserState}=await import('./browser-state.mjs')
  const parent=await mkdtemp(join(tmpdir(),'team-selective-'))
  const directory=join(parent,'state')
  const doc=random()
  const seeds=['admin','alice','bob','reader','commenter'].map(device=>{
    const {privateKey,...seed}=user(['alice','bob'].includes(device)?'editor':device)
    return {...seed,org:'atelier',space:'essai',doc,device}
  })
  const [admin,editor]=seeds
  const ctx={org:'atelier',space:'essai',doc,device:'admin',generation:1,epoch:1}
  const initial=browserState({directory,create:true,port:17020,selective:true})
  const relay=await startRelay(initial.path,seeds,false,initial)
  let store
  t.after(async()=>{
    store?.close()
    await rm(parent,{recursive:true,force:true})
  })
  async function post(route,data,status,member=admin){
    const res=await fetch(relay.url+'/'+route,{method:'POST',headers:{
      Authorization:'Bearer '+member.token,'Content-Type':'application/json'
    },body:JSON.stringify(data)})
    assert.equal(res.status,status)
    return res.json()
  }
  try{
    await post('roster',{...ctx,device:editor.device},403,editor)
    await post('revoke',{...ctx,target:'admin'},409)
    await post('revoke',{...ctx,target:'reader'},200)
    await post('revoke',{...ctx,target:'alice'},409)
    await post('rotate',ctx,403)
    await post('rotateLocal',ctx,404)
    const roster=await post('roster',ctx,200)
    assert.equal(roster.blocked,true)
    assert.deepEqual(roster.devices.map(row=>row.device),['admin','alice','bob','commenter'])
    assert.ok(roster.devices.every(row=>Object.keys(row).sort().join(',')==='device,publicKey,role'))
  }finally{await relay.close()}
  const state=browserState({directory,create:false})
  store=openStore(state.path,state)
  state.ready()
  assert.equal(state.selective,true)
  assert.equal(store.roster(admin.token,ctx).blocked,true)
  assert.throws(()=>store.rotate(admin.token,ctx),{status:403})
  assert.throws(()=>store.rotateLocal(editor.token,{...ctx,device:editor.device}),{status:403})
  assert.deepEqual(store.rotateLocal(admin.token,ctx),{blocked:false,epoch:2})
  ctx.epoch=2
  assert.throws(()=>store.rotateLocal(admin.token,ctx),{status:409})
  store.reconcileRestore()
  assert.throws(()=>store.roster(admin.token,ctx),{status:409})
  assert.throws(()=>store.rotateLocal(admin.token,ctx),{status:409})
})

test('Registre sélectif persistant, invitation après rotation et instantané d’un éditeur invité',async t=>{
  const {browserState}=await import('./browser-state.mjs')
  const parent=await mkdtemp(join(tmpdir(),'team-members-'))
  const directory=join(parent,'state')
  const base={org:'atelier',space:'essai',doc:random()}
  const seeds=['admin','alice','bob','reader','commenter'].map(device=>{
    const {privateKey,...seed}=user(['alice','bob'].includes(device)?'editor':device)
    return {...seed,...base,device}
  })
  const guest={...user('editor'),...base,device:'g_aaaaaaaaaaaaaaaa'}
  const member={device:guest.device,role:guest.role,subject:'Membre-01',publicKey:guest.publicKey}
  const members=[member,{...member,device:'g_0000000000000000',role:'reader',subject:'Membre-02',publicKey:user('reader').publicKey}]
  let store
  t.after(async()=>{store?.close();await rm(parent,{recursive:true,force:true})})
  function open(create=false){
    store?.close()
    const state=browserState(create ? {directory,create,port:17333,selective:true,members} : {directory,create})
    store=openStore(state.path,state)
    if(create) for(const row of seeds) store.seed(row)
    state.ready()
    assert.deepEqual(state.members,members)
  }
  open(true)
  const token=seeds[0].token
  const admin={...base,device:'admin',generation:1,epoch:1}
  store.revoke(token,{...admin,target:'bob'})
  store.rotateLocal(token,admin)
  admin.epoch=2
  const invitation={...admin,inviteId:random(),role:member.role,target:guest.device,subject:member.subject,publicKey:guest.publicKey}
  for(const invalid of [{target:'guest'},{subject:'Inconnu'},{role:'reader'},{publicKey:members[1].publicKey}]){
    assert.throws(()=>store.invite(token,{...invitation,...invalid}),{status:403})
  }
  store.invite(token,invitation)
  open()
  const body={...admin,device:guest.device,subject:member.subject,inviteId:invitation.inviteId}
  store.accept(guest.token,{...body,proof:signAcceptance(body,guest.token,guest.privateKey)})
  const query={...admin,device:guest.device,channel:'text'}
  const update={...await message(guest),...query}
  store.append(guest.token,{...update,signature:signMessage(update,guest.privateKey)})
  const snapshot={...query,v:1,frontier:1,cipher:randomBytes(50).toString('base64')}
  store.snapshot(guest.token,{...snapshot,signature:signSnapshot(snapshot,guest.privateKey)})
  open()
  assert.equal(store.latest(guest.token,query).snapshot.device,guest.device)
  store.revoke(token,{...admin,target:guest.device})
  store.rotateLocal(token,admin)
  open()
  assert.throws(()=>store.invite(token,{...invitation,epoch:3,inviteId:random()}),{status:409})
})

test('Séparation atomique du texte et des blocs structurés, y compris après reprise',async t=>{
  const admin=user('admin'),editor=user('editor'),reader=user('reader')
  const {post,restart}=await lab(t,admin,editor,reader)
  const stale=await message(editor),rich=await message(admin,'text',1,3)
  await post('append',editor,await message(editor,'text',1,4),409)
  await post('initialize',reader,await message(reader,'text',1,3),403)
  assert.deepEqual(await post('initialize',admin,rich,200),{seq:1})
  await post('append',editor,stale,409)
  await post('append',admin,await message(admin,'comment'),409)
  await post('append',reader,await message(reader,'text',1,4),403)
  await restart()
  await post('initialize',editor,await message(editor,'text',1,2),409)
  assert.deepEqual(await post('append',editor,await message(editor,'text',1,4),200),{seq:2})
  await post('append',editor,stale,409)
})

function scopedMessage(version,member,after=0,size=48){
  const {org,space,doc,device}=member
  const body={org,space,doc,device,epoch:1,generation:1,channel:'text',v:after?version+1:version,
    operation:after.toString(16).padStart(8,'0')+random().slice(8),
    cipher:randomBytes(size).toString('base64')}
  return {...body,signature:signMessage(body,member.privateKey)}
}

for(const [label,version] of [['PDF',5],['Projet',7]]){
  const signed=scopedMessage.bind(null,version)
  test(label+' isolé, concurrence, accusés perdus, refus des instantanés et révocation',async t=>{
    const admin=user('admin'),editor=user('editor'),commenter=user('commenter'),reader=user('reader')
    const {post,restart}=await lab(t,admin,editor,commenter,reader)
    const initial=signed(editor),first=signed(editor,1)
    await post('append',editor,first,409)
    for(const member of [reader,commenter])
      await post('initialize',member,signed(member),403)
    await post('initialize',admin,signed(admin,0,49153),400)
    assert.deepEqual(await post('initialize',editor,initial,200),{seq:1})
    await post('initialize',admin,signed(admin),409)
    for(const member of [reader,commenter])
      await post('append',member,signed(member,1),403)
    for(const [channel,v] of [['text',1],['comment',1],['text',4]])
      await post('append',admin,await message(admin,channel,1,v),409)
    await post('append',admin,scopedMessage(version===5?7:5,admin,1),409)
    await post('append',admin,signed(admin,1,49153),400)
    assert.deepEqual(await post('append',editor,first,200),{seq:2})
    await post('append',admin,signed(admin,1),409)
    await post('append',admin,signed(admin,2),200)
    await restart()
    assert.deepEqual(await post('initialize',editor,initial,200),{seq:1})
    assert.deepEqual(await post('append',editor,first,200),{seq:2})
    const snapshot={...context(admin),channel:'text',frontier:3,v:1,cipher:first.cipher}
    await post('snapshot',admin,{...snapshot,signature:signSnapshot(snapshot,admin.privateKey)},409)
    const {messages}=await post('pull',reader,query(reader),200)
    assert.deepEqual(messages.map(m=>m.v),[version,version+1,version+1])
    await post('revoke',admin,{...context(admin),target:editor.device},200)
    await post('append',editor,first,403)
    await post('initialize',editor,initial,403)
  })

  test(label+' persistant, migration sur première écriture et reprise',async t=>{
    const {browserState}=await import('./browser-state.mjs')
    const parent=await mkdtemp(join(tmpdir(),'team-pdf-'))
    const directory=join(parent,'state'),doc=random()
    const members=['admin','alice','bob','reader','commenter'].map(device=>({
      ...user(['alice','bob'].includes(device)?'editor':device),org:'atelier',space:'essai',doc,device}))
    const [admin,editor]=members
    let store
    t.after(async()=>{store?.close();await rm(parent,{recursive:true,force:true})})
    function open(create=false){
      const state=browserState({directory,create,port:create?17020:undefined})
      let db
      const prepare=state.prepare
      state.prepare=connection=>{db=connection;prepare(connection)}
      store=openStore(state.path,state)
      if(create){
        for(const {privateKey,...seed} of members) store.seed(seed)
        // Simulate an old schema before the first durable state fingerprint.
        const {sql}=db.prepare("SELECT sql FROM sqlite_schema WHERE name='messages'").get()
        db.exec('DROP TABLE messages')
        const prior=sql.replace('v IN (2,3,5,7)','v IN (2,3,5)').replace(' OR (v IN (8,9,10,11) AND seq BETWEEN 2 AND 4096)','')
        db.exec(version===7 ? prior : prior.replace('v IN (2,3,5)','v IN (2,3)').replace(' OR (v=6 AND seq BETWEEN 2 AND 101)',''))
      }
      state.ready()
    }
    open(true)
    store.close()
    store=null
    open()
    store.initialize(admin.token,signed(admin,0,49152))
    let last
    for(let i=1;i<=100;i++){
      last=signed(editor,i)
      assert.equal(store.append(editor.token,last).seq,i+1)
    }
    store.close()
    store=null
    open()
    assert.equal(store.append(editor.token,last).seq,101)
    if(version===5) assert.throws(()=>store.append(editor.token,signed(editor,101)),{status:507})
  })
}

test('Projet : borne de 4096 opérations et rejeu à la limite',t=>{
  const store=openStore(':memory:')
  t.after(()=>store.close())
  const member=user('editor')
  store.seed(member)
  store.initialize(member.token,scopedMessage(7,member))
  let last
  for(let i=1;i<4096;i++){
    last=scopedMessage(7,member,i)
    store.append(member.token,last)
  }
  assert.equal(store.append(member.token,last).seq,4096)
  assert.throws(()=>store.append(member.token,scopedMessage(7,member,4096)),{status:507})
})

test('Projet : commentaires, archivage exclusif et reprise après perte de réponse',async t=>{
  const admin=user('admin'),editor=user('editor'),commenter=user('commenter'),reader=user('reader')
  const {post,restart}=await lab(t,admin,editor,commenter,reader)
  const append=(member,v,after,status)=>post('append',member,scopedMessage(v-1,member,after),status)
  await post('initialize',editor,scopedMessage(7,editor),200)
  await append(reader,9,1,403)
  await append(commenter,8,1,403)
  await append(admin,11,1,409)
  for(const member of [editor,reader,commenter]) await append(member,10,1,403)
  await append(commenter,9,1,200)
  await append(editor,9,2,200)
  await append(admin,9,3,200)
  await append(admin,10,3,409)
  const archived=scopedMessage(9,admin,4)
  await post('append',admin,archived,200)
  await restart()
  assert.deepEqual(await post('append',admin,archived,200),{seq:5})
  for(const member of [admin,editor]){
    await append(member,8,5,409)
    await append(member,9,5,409)
  }
  await append(commenter,9,5,409)
  await append(admin,10,5,409)
  await append(editor,11,5,403)
  await append(admin,11,4,409)
  await append(admin,11,5,200)
  await append(admin,11,6,409)
  await append(editor,8,6,200)
  assert.deepEqual(await post('append',admin,archived,200),{seq:5})
  await append(commenter,9,7,200)
  const {messages}=await post('pull',reader,query(reader),200)
  assert.deepEqual(messages.map(m=>m.v),[7,9,9,9,10,11,8,9])
})

test('Projet v8 antérieur, migration paresseuse et conservation du verrou après sauvegarde',async t=>{
  const {browserState}=await import('./browser-state.mjs')
  const {capture,install,release}=await import('./browser-archive.mjs')
  const parent=await mkdtemp(join(tmpdir(),'project-archive-'))
  const source=join(parent,'source'),dest=join(parent,'restored'),doc=random()
  const members=['admin','alice','bob','reader','commenter'].map(device=>({
    ...user(['alice','bob'].includes(device)?'editor':device),org:'atelier',space:'essai',doc,device}))
  const [admin,editor,,,commenter]=members
  let store
  t.after(async()=>{store?.close();await rm(parent,{recursive:true,force:true})})
  function open(directory,create=false){
    const state=browserState(create?{directory,create,port:17023,selective:true}:{directory,create})
    const prepare=state.prepare
    let db
    state.prepare=connection=>{db=connection;prepare(connection)}
    store=openStore(state.path,state)
    const schema=()=>db.prepare("SELECT sql FROM sqlite_schema WHERE name='messages'").get().sql
    if(create){
      for(const {privateKey,...seed} of members) store.seed(seed)
      const prior=schema().replace('v IN (8,9,10,11)','v=8')
      db.exec('DROP TABLE messages')
      db.exec(prior)
      store.initialize(admin.token,scopedMessage(7,admin))
      store.append(editor.token,scopedMessage(7,editor,1))
    }
    state.ready()
    return schema
  }
  open(source,true)
  store.close()
  const schema=open(source)
  assert.match(schema(),/v=8 AND/)
  assert.throws(()=>store.append(commenter.token,scopedMessage(8,commenter,1)),{status:409})
  assert.match(schema(),/v=8 AND/)
  store.append(commenter.token,scopedMessage(8,commenter,2))
  assert.match(schema(),/v IN \(8,9,10,11\)/)
  store.append(admin.token,scopedMessage(9,admin,3))
  store.close()
  store=null
  const {bytes}=capture(source)
  install(bytes,dest)
  release(dest,image=>image.bytes.equals(bytes))
  open(dest)
  assert.throws(()=>store.append(editor.token,scopedMessage(7,editor,4)),{status:409})
  assert.equal(store.append(admin.token,scopedMessage(10,admin,4)).seq,5)
  assert.equal(store.append(editor.token,scopedMessage(7,editor,5)).seq,6)
})
