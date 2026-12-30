import test from 'node:test'
import assert from 'node:assert/strict'
import {open,openInvited} from '../portable/engine.js'
import {S3} from '../portable/s3.js'
import {randomId} from '../portable/crypto.js'
import {decodeInvitation} from '../portable/invitation.js'
import {legacyReader} from '../portable/tests/legacy-invitation.mjs'
import {eligible,openCopy} from '../portable/documents/drive-copy.js'

test('Copie locale · TXT et Markdown uniquement, de zéro à 2 Mio inclus',()=>{
  const owner={access:'owner',locked:false}
  const file={folder:false,id:randomId(),size:0,name:'vide.TXT'}
  assert.equal(eligible(owner,file),true)
  assert.equal(eligible(owner,{...file,name:'Note.Md',size:2*1024*1024}),true)
  for(const patch of [{folder:true},{id:''},{name:'texte.md.exe'},{name:'rapport.pdf'},
    {size:-1},{size:0.5},{size:NaN},{size:2*1024*1024+1}])
    assert.equal(eligible(owner,{...file,...patch}),false)
  for(const access of ['inbox','reader','contributor','depositor',undefined])
    assert.equal(eligible({access,locked:false},file),false)
})

for(const version of [1,2]) test('Copie locale v'+version+' · refus au lecteur invité et au propriétaire verrouillé',async t=>{
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',
    accessKey:'owner',secretKey:randomId()}
  const objects=new Map()
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async prefix=>[...objects.keys()].filter(k=>k.startsWith(prefix)))
  const get=t.mock.method(S3.prototype,'get',async path=>objects.get(path)?.slice())
  const put=t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    if(objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    objects.set(path,bytes.slice())
  })
  const password=randomId(),phrase=randomId()
  const owner=await open(config,password,{create:true,version})
  t.after(()=>owner.lock())
  await owner.upload('',[new File(['Test'],'note.md')])
  const [entry]=owner.entries
  assert.equal(eligible(owner,entry),true)
  const invitation=await legacyReader(owner.coordinates,objects.get('account.key'),password,phrase)
  const {space}=await decodeInvitation(invitation,phrase)
  const reader=await openInvited({...config,accessKey:'reader',secretKey:randomId()},phrase,space,'reader')
  t.after(()=>reader.lock())
  assert.equal(reader.version,version)
  assert.equal(reader.access,'reader')
  assert.equal(reader.locked,false)
  assert.equal(await (await reader.read(entry.id)).text(),'Test')
  const reads=get.mock.callCount(),writes=put.mock.callCount()
  async function denied(session,signal=new AbortController().signal,isCurrent=()=>true){
    await assert.rejects(openCopy({session,entry,password:randomId(),signal,isCurrent}),{name:'AbortError'})
  }
  assert.equal(eligible(reader,entry),false)
  await denied(reader)
  await denied(owner,AbortSignal.abort())
  await denied(owner,undefined,()=>false)
  owner.lock()
  assert.equal(eligible(owner,entry),false)
  await denied(owner)
  assert.equal(get.mock.callCount(),reads)
  assert.equal(put.mock.callCount(),writes)
})
