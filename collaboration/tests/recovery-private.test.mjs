import test from 'node:test'
import assert from 'node:assert/strict'
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {station} from './drive-station.mjs'
import {sealPrivate,openPrivate} from './recovery-private.mjs'

test('Poste Drive vierge, retrait, archives croisées et chemins privés',async t=>{
  const root=mkdtempSync(join(tmpdir(),'guuu-private-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const keys=root+'/keys',files=root+'/files',archive=root+'/archive',key=root+'/key'
  const next=root+'/restored',out=root+'/out'
  for(const path of [keys,files])mkdirSync(path,{mode:0o700})
  const write=(path,data)=>writeFileSync(path,data,{mode:0o600})
  write(files+'/original.pdf','%PDF-1.7')
  write(files+'/linked.txt','fictif')
  const space='s_'+'a'.repeat(32),doc='b'.repeat(64),digest='d'.repeat(64)
  const label=Buffer.alloc(32,1).toString('base64')
  let room
  const request=async(url,{body})=>{
    const p=JSON.parse(body)
    if(p.action==='list')return Response.json({spaces:[room]})
    if(p.action==='create'){
      room={space,label,epoch:1,members:['admin','bob'],roles:{admin:'admin',bob:'editor'},signers:p.members,documents:[]}
      return Response.json({space})
    }
    if(p.action==='append'){
      room.documents.push({doc,label,slot:1,logins:p.logins,revision:1,trashed:false,metadata:null})
      return Response.json({doc,slot:1})
    }
    if(p.action==='manage'){
      const entry=room.documents[0]
      assert.equal(p.owner,'v1')
      assert.equal(p.revision,entry.revision)
      assert.equal(p.epoch,room.epoch)
      assert.equal(p.doc,doc)
      if(p.operation==='restore'){
        room.epoch++
        room.signers=p.members
        entry.logins=p.documents[0].logins
        entry.trashed=false
      }else{
        assert.deepEqual(p.members,[])
        assert.deepEqual(p.documents,[])
        if(p.operation==='trash')entry.trashed=true
        else entry.metadata=p.metadata
      }
      entry.revision++
      if(entry.revision===5)throw Error('Accusé perdu')
      return Response.json({epoch:room.epoch,revision:entry.revision})
    }
    room={...room,epoch:2,members:['admin'],roles:{admin:'admin'},signers:p.members}
    room.documents[0].logins=p.documents[0].logins
    return Response.json({epoch:2})
  }
  const start=path=>station(path,'c'.repeat(64),()=> 'http://127.0.0.1:9000',request)
  const apply=start(keys)
  const ticket=JSON.parse(readFileSync(keys+'/drive-v1.json')).ticket
  await apply(ticket,{action:'create',space,label,members:['admin','bob']})
  await apply(ticket,{action:'append',space,epoch:1,doc,label})
  await apply(ticket,{action:'change',space,epoch:1,target:'bob',role:'remove',history:false})
  const metadata=Buffer.alloc(1024,3).toString('base64')
  const manage=(revision,operation,metadata=null)=>apply(ticket,{action:'manage',space,epoch:2,doc,revision,operation,metadata})
  await assert.rejects(manage(1,'rename',Buffer.alloc(1025).toString('base64')))
  await assert.rejects(manage(1,'move','clair'))
  await assert.rejects(manage(1,'restore'))
  assert.deepEqual(await manage(1,'rename',label),{revision:2,epoch:2})
  await assert.rejects(manage(1,'rename',metadata),{code:'CONFLICT'})
  const raced=station(keys,'c'.repeat(64),()=> 'http://127.0.0.1:9000',async(url,init)=>
    JSON.parse(init.body).action==='manage'?new Response(null,{status:409}):request(url,init))
  await assert.rejects(raced(ticket,{action:'manage',space,epoch:2,doc,revision:2,operation:'move',metadata}),
    {code:'CONFLICT'})
  assert.deepEqual(await manage(2,'move',metadata),{revision:3,epoch:2})
  await assert.rejects(manage(3,'trash',label))
  assert.deepEqual(await manage(3,'trash'),{revision:4,epoch:2})
  await assert.rejects(manage(4,'rename',label))
  await assert.rejects(manage(4,'restore'))
  assert.equal(room.epoch,3)
  assert.ok(!existsSync(keys+'/'+space+'/epoch-3'))
  const recovered=await start(keys)(ticket,{action:'list'})
  assert.deepEqual(recovered.spaces[0].documents,[{doc,label,slot:1,revision:5,trashed:false,metadata}])
  await assert.rejects(manage(4,'restore'),{code:'CONFLICT'})
  const kit=epoch=>JSON.parse(readFileSync(keys+'/'+space+'/epoch-'+epoch+'/'+doc+'/admin.json'))
  assert.ok(kit(2).loginPrivateKey!==kit(3).loginPrivateKey)
  for(const channel of ['keys','commentKeys','presenceKeys']){
    assert.equal(kit(3)[channel].length,3)
    assert.ok(kit(3)[channel][2][1]!==kit(2)[channel][1][1])
  }
  const save=()=>sealPrivate(keys,files,archive,key,digest)
  const load=(file=archive,secret=key,ref=digest)=>openPrivate(next,out,file,secret,ref)
  await save()
  await assert.rejects(save())
  await sealPrivate(keys,files,archive+'2',key+'2',digest)
  await assert.rejects(load(archive,key+'2'))
  await assert.rejects(load(archive,key,'e'.repeat(64)))
  const damaged=readFileSync(archive)
  damaged[damaged.length-1]^=1
  write(root+'/bad',damaged)
  await assert.rejects(load(root+'/bad'))
  symlinkSync(key,key+'3')
  await assert.rejects(load(archive,key+'3'))
  chmodSync(key,0o644)
  await assert.rejects(load())
  chmodSync(key,0o600)
  assert.ok(!existsSync(next) && !existsSync(out))
  rmSync(files+'/linked.txt')
  const another=()=>sealPrivate(keys,files,archive+'4',key+'4',digest)
  await assert.rejects(another())
  symlinkSync(files+'/original.pdf',files+'/linked.txt')
  await assert.rejects(another())
  rmSync(keys,{recursive:true})
  rmSync(files,{recursive:true})
  await load()
  await assert.rejects(load())
  const result=await start(next)(ticket,{action:'list'})
  assert.deepEqual(result,recovered)
  assert.deepEqual(result.spaces[0].retired,['bob'])
  const dir=next+'/.station-v1/'+space
  for(const path of [dir,dir+'/epoch-3-1000']){
    assert.match(JSON.parse(readFileSync(path+'/members.json')).signers.bob,/^-----BEGIN PUBLIC KEY-----/)
  }
  assert.ok(!existsSync(next+'/'+space+'/'+doc))
  assert.ok(!existsSync(next+'/'+space+'/epoch-3/'+doc+'/bob.json'))
  assert.equal(readFileSync(out+'/linked.txt','utf8'),'fictif')
  assert.equal(readFileSync(out+'/original.pdf','utf8'),'%PDF-1.7')
})
