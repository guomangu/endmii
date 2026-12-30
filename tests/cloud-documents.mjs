import test from 'node:test'
import assert from 'node:assert/strict'
import {openDocuments} from '../portable/documents/documents.js'
import {randomId} from '../portable/crypto.js'

const encode = text => new TextEncoder().encode(text)
const source = {name:'titre confidentiel.txt',format:'txt',bytes:encode('source confidentielle')}
const error = status => Object.assign(new Error('simulated failure'), {status})

async function fixture(t) {
  t.mock.method(globalThis,'fetch',async () => assert.fail('Réseau interdit'))
  const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const space = randomId()
  const rows = new Map()
  const store = {
    simulated:true, qualified:true,
    async get(path) { return structuredClone(rows.get(path) ?? null) },
    async list(prefix,cursor) {
      const keys = [...rows.keys()].filter(k => k.startsWith(prefix) && (!cursor || k > cursor)).sort()
      return {keys:keys.slice(0,1),next:keys.length > 1 ? keys[0] : null}
    },
    async put(path,bytes,condition) {
      assert.ok(path.startsWith('documents/v1/'+space+'/'))
      const head = path.endsWith('/head')
      if (head && store.before) await store.before(path)
      if (condition.create === true) {
        if (rows.has(path)) throw error(412)
      } else {
        assert.ok(head && condition.match && rows.has(path))
        if (condition.match !== rows.get(path).etag) throw error(412)
      }
      const etag = '"'+randomId()+'"'
      rows.set(path,{bytes:bytes.slice(),etag})
      if (head && store.after) await store.after(path)
      return {etag}
    }
  }
  const open = (options={}) => openDocuments({key,space,store,...options})
  return {open,rows,store,space,key}
}

test('Deux clients gardent les deux branches, puis résolution explicite',async t=>{
  const {open,rows} = await fixture(t)
  const a = open(), b = open()
  const {id,revision} = await a.create(source)
  const results = await Promise.all([a,b].map((client,i) =>
    client.update(id,revision,{bytes:encode('contribution '+i)})))
  assert.deepEqual(results.map(r=>r.status).sort(),['conflict','published'])
  for (const [i,r] of results.entries())
    assert.deepEqual(await open().exportBytes(id,r.revision),encode('contribution '+i))
  const winner = results.find(r=>r.status==='published')
  const branch = results.find(r=>r.status==='conflict')
  assert.deepEqual(await open().unpublished(id),[branch.revision])
  assert.deepEqual(await open().history(id),[winner.revision,revision])
  const resolved = await b.update(id,winner.revision,{name:'nouveau.txt',folder:'notes',bytes:encode('A+B')})
  assert.equal(resolved.status,'published')
  assert.equal((await open().read(id)).folder,'notes')
  assert.deepEqual(await a.exportBytes(id,revision),source.bytes)
  for (const [path,{bytes}] of rows) {
    assert.ok(!path.includes(source.name))
    for (const text of [source.name,'source confidentielle','contribution','nouveau.txt'])
      assert.equal(Buffer.from(bytes).includes(text),false)
  }
})

test('Corbeille, appareil périmé, restauration et pagination depuis un autre client',async t=>{
  const {open} = await fixture(t)
  const a = open()
  const {id,revision} = await a.create(source)
  const copy = await a.create(source)
  assert.notEqual(id,copy.id)
  const removed = await a.remove(id,revision)
  assert.equal((await open().read(id)).deleted,true)
  assert.equal((await open().update(id,revision,{name:'ancien.txt'})).status,'conflict')
  await assert.rejects(async ()=>a.update(id,removed.revision,{name:'interdit.txt'}))
  await assert.rejects(async ()=>a.exportBytes(id))
  assert.equal((await open().list()).length,2)
  const restored = await open().restore(id,removed.revision,revision)
  assert.equal(restored.status,'published')
  assert.notEqual(restored.revision,revision)
  assert.deepEqual(await a.exportBytes(id),source.bytes)
  assert.deepEqual(await a.history(id),[restored.revision,removed.revision,revision])
})

test('409, réponse perdue après publication et nouvelle tête avant relecture',async t=>{
  const {open,store} = await fixture(t)
  const a = open(), b = open()
  let attempts = 0
  store.before = () => { if (++attempts===1) throw error(409) }
  const {id,revision} = await a.create(source)
  assert.equal(attempts,2)
  store.after = async () => {
    store.after = null
    const first = await b.read(id)
    await b.update(id,first.revision,{name:'suivant.txt'})
    throw new TypeError('réponse perdue')
  }
  const write = await a.update(id,revision,{bytes:encode('ajout')})
  assert.equal(write.status,'published')
  assert.equal((await a.read(id)).name,'suivant.txt')
  assert.equal((await b.history(id))[1],write.revision)
  assert.equal(attempts,4)
})

test('Découpage, altération et séparation des espaces',async t=>{
  const {open,rows} = await fixture(t)
  const a = open()
  const bytes = new Uint8Array(4*1024*1024+1)
  bytes[bytes.length-1] = 23
  const {id} = await a.create({...source,bytes})
  assert.deepEqual(await a.exportBytes(id),bytes)
  assert.deepEqual(await open({space:randomId()}).list(),[])
  const blocks = [...rows.keys()].filter(path=>path.includes('/blocks/'))
  assert.equal(blocks.length,2)
  rows.get(blocks[1]).bytes[14] ^= 1
  await assert.rejects(async ()=>a.exportBytes(id))
})

test('Cible non qualifiée, chemins invalides et verrouillage',async t=>{
  const {open,store,rows} = await fixture(t)
  for (const option of [{qualified:false},{simulated:false}])
    await assert.rejects(async ()=>open({store:{...store,...option}}).create(source))
  await assert.rejects(async ()=>open({space:'../drive'}).create(source))
  const a = open()
  const creating = a.create(source)
  a.lock()
  await assert.rejects(async ()=>creating)
  await assert.rejects(async ()=>a.list())
  assert.equal(rows.size,0)
})

test('Archive indépendante, refus des données incomplètes avant installation',async t=>{
  const {packArchive,restoreArchive} = await import('../portable/documents/archive.js')
  const from = await fixture(t)
  const to = await fixture(t)
  const client = from.open()
  const {id,revision} = await client.create(source)
  const v1 = await client.update(id,revision,{name:'renommé.txt'})
  const conflict = await client.update(id,revision,{bytes:encode('branche')})
  const password = randomId()
  const input = {...from,snapshot:()=>[...from.rows]}
  const archive = await packArchive(input,password)
  const output = {...to,install(rows) {
    assert.equal(to.rows.size,0)
    for (const [k,v] of rows) to.rows.set(k,v)
  }}
  await assert.rejects(restoreArchive(output,password,archive.slice(0,-1)))
  await assert.rejects(restoreArchive(output,randomId(),archive))
  assert.equal(to.rows.size,0)
  assert.equal(await restoreArchive(output,password,archive),1)
  assert.deepEqual(await to.open().history(id),[v1.revision,revision])
  assert.deepEqual(await to.open().unpublished(id),[conflict.revision])
  assert.deepEqual(await to.open().exportBytes(id,conflict.revision),encode('branche'))
  from.rows.delete([...from.rows.keys()].find(path=>path.endsWith('/head')))
  await assert.rejects(packArchive(input,password))
})

test('archive indépendante de deux copies, refus atomique puis récupération des versions',async t=>{
  const {packArchive,restoreArchive}=await import('../portable/documents/archive.js')
  const from=await fixture(t)
  const docs=from.open()
  const a=await docs.create(source)
  const b=await docs.create({...source,name:'autre.txt'})
  await docs.update(a.id,a.revision,{bytes:encode('texte révisé')})
  const password='archive fictive indépendante'
  const bytes=await packArchive({...from,snapshot:()=>[...from.rows]},password)
  docs.lock()
  from.rows.clear()
  const to=await fixture(t)
  to.install=entries=>{for(const [k,v] of entries) to.rows.set(k,v)}
  const altered=bytes.slice()
  altered[altered.length-1]^=1
  await assert.rejects(restoreArchive(to,'autre phrase de test',bytes))
  await assert.rejects(restoreArchive(to,password,altered))
  assert.equal(to.rows.size,0)
  assert.equal(await restoreArchive(to,password,bytes),2)
  const restored=to.open()
  assert.deepEqual(await restored.exportBytes(a.id),encode('texte révisé'))
  assert.deepEqual(await restored.exportBytes(a.id,a.revision),source.bytes)
  assert.deepEqual(await restored.exportBytes(b.id),source.bytes)
  restored.lock()
})

test('Sauvegarde synchronisée refuse les changements du contenu ou du brouillon durant le chiffrement',async t=>{
  const {backupSync}=await import('../portable/documents/sync-archive.js')
  const {createKeys}=await import('../portable/crypto.js')
  const sourceStore=await fixture(t)
  const {rows,space,key}=sourceStore
  const {id}=await sourceStore.open().create(source)
  const scope='test-archive-'+space
  const password='mot de passe du profil'
  const secret='mot de passe de sauvegarde'
  const {envelope:wrapped}=await createKeys(password,scope)
  let checks=0,failDraft=false,changed=false
  const seen=new Set()
  const options={key,wrapped,scope,space,guard(){},drafts:{
    async assertEmpty(ids){
      assert.deepEqual(ids,[id])
      if(++checks===2 && failDraft) throw Error('Brouillon en cours')
    }
  },store:{
    async list(){return {keys:[...rows.keys()],next:null}},
    async get(path){
      const object=structuredClone(rows.get(path))
      // Simulate a broken backend returning changed bytes with an old ETag.
      if(changed && seen.has(path)) object.bytes[0]^=1
      seen.add(path)
      return object
    }
  }}
  await assert.rejects(backupSync(options,password),/différent/)
  changed=true
  await assert.rejects(backupSync(options,secret),{status:409})
  changed=false
  failDraft=true
  checks=0
  await assert.rejects(backupSync(options,secret),/Brouillon/)
  assert.equal(checks,2)
})

test('Un bloc interrompu sans manifeste ne masque aucune branche complète et reste intact',async t=>{
  const {backupSync}=await import('../portable/documents/sync-archive.js')
  const {restoreArchive}=await import('../portable/documents/archive.js')
  const {createKeys}=await import('../portable/crypto.js')
  const from=await fixture(t)
  const client=from.open()
  const {id,revision}=await client.create(source)
  const published=await client.update(id,revision,{bytes:encode('tête')})
  const branch=await client.update(id,revision,{bytes:encode('branche conservée')})
  const path=[...from.rows.keys()].find(k=>k.includes('/blocks/'))
  const fragment=path.replace(/\/blocks\/[^/]+\//,'/blocks/'+randomId()+'/')
  const orphan=path.replace('/'+id+'/','/'+randomId()+'/')
  from.rows.set(fragment,structuredClone(from.rows.get(path)))
  from.rows.set(orphan,structuredClone(from.rows.get(path)))
  const before=structuredClone(from.rows)
  const scope='essai-'+from.space
  const {envelope:wrapped}=await createKeys('profil indépendant',scope)
  const password='archive des révisions'
  const store={...from.store,list:()=>({keys:[...from.rows.keys()],next:null})}
  const bytes=await backupSync({...from,wrapped,scope,guard(){},store,drafts:{async assertEmpty(){}}},password)
  assert.deepEqual(from.rows,before)
  const to=await fixture(t)
  const install=entries=>{for(const [key,row] of entries) to.rows.set(key,row)}
  assert.equal(await restoreArchive({...to,install},password,bytes),1)
  const recovered=to.open()
  assert.deepEqual(await recovered.history(id),[published.revision,revision])
  assert.deepEqual(await recovered.unpublished(id),[branch.revision])
  assert.deepEqual(await recovered.exportBytes(id,branch.revision),encode('branche conservée'))
  assert.equal(to.rows.size,from.rows.size-2)
})
