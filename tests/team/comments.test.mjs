import assert from 'node:assert/strict'
import test from 'node:test'
import {generateKeyPairSync} from 'node:crypto'
import {teamClient} from './client.mjs'
import {openStore} from './store.mjs'
import {randomId} from '../../portable/crypto.js'

async function lab(t) {
  const store=openStore(':memory:')
  t.after(()=>store.close())
  const members=['editor','commenter','reader'].map(role=>({
    role,device:role,token:randomId(),org:'atelier',space:'essai',doc:'note',
    ...generateKeyPairSync('ed25519',{publicKeyEncoding:{format:'pem',type:'spki'},
      privateKeyEncoding:{format:'pem',type:'pkcs8'}})
  }))
  for(const {privateKey,...identity} of members) store.seed(identity)
  const authors=members.map(user=>[user.device,user.publicKey])
  const generate=()=>crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const keys=new Map([[1,await generate()]]),commentKeys=new Map([[1,await generate()]])
  const traffic=[]
  function request(route,token,body) {
    traffic.push(body)
    return store[route](token,body)
  }
  function client(role,options={}) {
    const user=members.find(user=>user.role===role)
    const c=teamClient({...user,keys,commentKeys,authors,request,...options})
    t.after(()=>c.close())
    return c
  }
  const editor=client('editor'),commenter=client('commenter'),reader=client('reader')
  await editor.insert(0,'🌿 bonjour')
  await editor.sync()
  await commenter.sync()
  await reader.sync()
  return {editor,commenter,reader,client,traffic,request,keys}
}

test('Commentaires signés, ancrage relatif, remplacement et restauration depuis instantané',async t=>{
  const {editor,commenter,reader,traffic,client}=await lab(t)
  const id=await commenter.comment(3,10,'Remarque confidentielle')
  assert.equal(editor.comments.length,0)
  await editor.syncComments()
  await editor.reply(id,'Réponse confidentielle')
  await reader.syncComments()
  const thread={id,device:'commenter',text:'Remarque confidentielle',start:3,end:10,detached:false,
    replies:[{device:'editor',text:'Réponse confidentielle'}]}
  assert.deepEqual(reader.comments,[thread])
  assert.equal(JSON.stringify(traffic).includes('confidentielle'),false)
  assert.equal(editor.after,1)
  await editor.insert(3,'ici ')
  await editor.sync()
  assert.equal(await editor.saveSnapshot(),2)
  const recovered=client('reader')
  await recovered.restoreSnapshot()
  await recovered.syncComments()
  assert.deepEqual(recovered.comments,[{...thread,start:7,end:14}])
  await editor.replace(7,7,'remplacement')
  await editor.sync()
  await reader.sync()
  assert.deepEqual(reader.comments,[{...thread,start:null,end:null,detached:true}])
  await editor.syncComments()
  assert.deepEqual(editor.comments,reader.comments)
})

test('Droits, bornes, isolement des clés et vérification des auteurs',async t=>{
  const {editor,commenter,reader,client,request,keys}=await lab(t)
  for(const c of [reader,commenter]) await assert.rejects(c.insert(0,'interdit'),{status:403})
  await assert.rejects(reader.comment(0,2,'interdit'),{status:403})
  await assert.rejects(commenter.comment(1,2,'demi-surrogate'))
  await assert.rejects(commenter.comment(0,0,'vide'))
  await assert.rejects(commenter.comment(0,2,'a'.repeat(2001)))
  await assert.rejects(commenter.reply('inconnu','texte'))
  const id=await editor.comment(0,2,'a'.repeat(2000))
  await reader.syncComments()
  await assert.rejects(reader.reply(id,'non'),{status:403})
  const wrong=client('reader',{commentKeys:keys})
  await assert.rejects(wrong.syncComments())
  const forged=client('reader',{request:(...args)=>{
    const result=request(...args)
    result.messages[0].device='commenter'
    return result
  }})
  await assert.rejects(forged.syncComments())
  assert.deepEqual(forged.comments,[])
  const offline=client('commenter',{request:(route,...args)=>{
    if(route==='append') throw Error('coupure')
    return request(route,...args)
  }})
  await offline.sync()
  await assert.rejects(offline.comment(0,2,'privé'),/coupure/)
  assert.equal(offline.pending,0)
  await offline.syncComments()
  assert.deepEqual(offline.comments,reader.comments)
})
