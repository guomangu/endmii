import test from 'node:test'
import assert from 'node:assert/strict'
import {cpSync,mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('Le client portable signe, chiffre et relit une opération sans le laboratoire',t=>{
  const root=mkdtempSync(join(tmpdir(),'guuu-portable-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  for(const path of ['team','crypto.js','argon2.js','documents/pdf-annotations.js','documents/task-link.js']){
    cpSync(new URL('../../portable/'+path,import.meta.url),join(root,path),{recursive:true})
  }
  const lock=JSON.parse(readFileSync(join(root,'team/package-lock.json')))
  assert.equal(lock.packages[''].dependencies.yjs,'13.6.33')
  assert.equal(lock.packages["node_modules/yjs"].version,"13.6.33")
  assert.equal(lock.packages[""].dependencies.sortablejs,"1.15.7")
  assert.equal(lock.packages["node_modules/sortablejs"].version,"1.15.7")
  const child=spawnSync(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict'
    import {generateKeyPairSync} from 'node:crypto'
    import {teamClient} from './team/client.mjs'
    import {browserProof} from './team/browser-proof.mjs'
    import {openBrowserOutbox} from './team/browser-outbox.mjs'
    assert.equal(typeof browserProof,'function')
    assert.equal(typeof openBrowserOutbox,'function')
    const {privateKey,publicKey}=generateKeyPairSync('ed25519',{
      publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}})
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const messages=[]
    const options={org:'atelier',space:'test',doc:'note',device:'alice',role:'editor',
      privateKey,authors:[['alice',publicKey]],keys:new Map([[1,key]]),
      request(route,token,body){
        if(route==='append')return {seq:messages.push({...body,seq:1})}
        assert.equal(route,'pull')
        return {messages:messages.slice(body.after)}
      }}
    const writer=teamClient(options)
    await writer.insert(0,'Texte privé')
    await writer.sync()
    writer.close()
    assert.equal(messages.length,1)
    assert(!JSON.stringify(messages).includes('Texte privé'))
    const reader=teamClient({...options,role:'reader',privateKey:undefined})
    await reader.sync()
    assert.equal(reader.text,'Texte privé')
    reader.close()
  `],{cwd:root,encoding:'utf8'})
  assert.equal(child.status,0,child.stderr)
  assert.doesNotMatch(child.stderr,/Yjs was already imported/)
})
