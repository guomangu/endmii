import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createJob} from '../catalog-job.js'
import {createCatalog} from '../catalog-store.js'
import {createMemoryIndexBackend} from '../local-index.js'

const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
const entry=(id='a',title='Nord')=>({id,parent:'',name:title+'.S01E01.mkv'})
function device(db=createMemoryIndexBackend(),profileId='one',entries=[entry()]){
  const controller=new AbortController()
  const session={signal:controller.signal,access:'owner',entries,revision:1,
    hasEntry:id=>entries.some(e=>e.id===id),
    openMediaCatalog:()=>createCatalog(session,key,{origin:'local',prefix:'vault',profileId},null,db)}
  const errors=[],views=[]
  const job=createJob(session,{onError:e=>errors.push(e),onChange:v=>views.push(v)})
  return {controller,db,session,job,views,errors,get view(){return views.at(-1)}}
}

// Stop the first encrypted segment write between validation and head publication.
// The checkpoint itself is stored first; no artificial delays or polling.
function barrier(db){
  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  const set=db.set.bind(db)
  let calls=0
  db.set=async(...args)=>{
    if(++calls===2){
      entered.resolve()
      await release.promise
    }
    return set(...args)
  }
  return {entered:entered.promise,release:release.resolve}
}

test('T04/T08 — verrouillage pendant écriture, autre profil puis reprise du premier',async()=>{
  const a=device(),gate=barrier(a.db)
  const scan=a.job.start()
  await gate.entered
  a.controller.abort()
  const before=a.views.length
  const b=device(a.db,'two',[entry('a','Sud')])
  await b.job.start()
  gate.release()
  await scan
  assert.equal(a.views.length,before)
  assert.equal(b.view.rows[0].title,'Sud')
  const reopened=device(a.db)
  await reopened.job.load()
  assert.equal(reopened.view.progress.status,'paused')
  assert.deepEqual(reopened.view.rows,[])
  await reopened.job.resume()
  assert.deepEqual(reopened.view.rows.map(r=>r.title),['Nord'])
  assert.deepEqual(reopened.errors,[])
})

test('T08 — droit perdu pendant une écriture, aucun résultat publié',async()=>{
  const a=device(),gate=barrier(a.db)
  const scan=a.job.start()
  await gate.entered
  a.session.entries.length=0
  gate.release()
  await scan
  assert.ok(a.views.every(v=>v.rows.length===0))
  assert.equal(a.view.progress.status,'paused')
  const reopened=device(a.db)
  await reopened.job.load()
  assert.deepEqual(reopened.view.rows,[])
})

test('T07/T09 — import simulé modifiant la révision pendant une analyse',async()=>{
  const a=device(),gate=barrier(a.db)
  const scan=a.job.start()
  await gate.entered
  a.session.entries.push(entry('b','Sud'))
  a.session.revision++
  gate.release()
  await scan
  assert.equal(a.view.progress.status,'done')
  assert.deepEqual(a.errors,[])
  assert.ok(a.views.every(v=>v.progress.status!=='paused'))
  assert.deepEqual(a.view.rows.map(r=>r.id).sort(),['a','b'])
  await a.job.start()
  assert.equal(a.view.rows.length,2)
})

test('T05/T10 — aperçu dans un onglet puis correction concurrente dans un autre',async()=>{
  const a=device(),b=device(a.db)
  await a.job.start()
  await b.job.load()
  const proposal=await a.job.start(['a'],{preview:true})
  const manual={...b.view.rows[0],manual:true,title:'Titre manuel'}
  await b.job.save([manual])
  await assert.rejects(a.job.save([{...proposal[0],title:'Autre',manual:true}]))
  const reopened=device(a.db)
  await reopened.job.load()
  assert.equal(reopened.view.rows[0].title,'Titre manuel')
  await reopened.job.start()
  assert.equal(reopened.view.rows[0].title,'Titre manuel')
})

test('T03/T06 — panne de publication locale, conservation du dernier lot et annulation',async()=>{
  const a=device()
  await a.job.start()
  a.session.entries.push(entry('b','Sud'))
  a.session.revision++
  const set=a.db.set.bind(a.db)
  let calls=0
  a.db.set=(...args)=>{
    if(++calls===2) throw new DOMException('quota','QuotaExceededError')
    return set(...args)
  }
  await a.job.start(['b'])
  assert.equal(a.view.progress.status,'paused')
  assert.equal(a.errors.length,1)
  await a.job.cancel()
  const reopened=device(a.db,'one',a.session.entries)
  await reopened.job.load()
  assert.equal(reopened.view.progress.status,'idle')
  assert.deepEqual(reopened.view.rows.map(r=>r.id),['a'])
})

test('T08/T10 — révocation, aperçu refusé et retour des droits sans perte de la correction',async()=>{
  const a=device(undefined,'one',[entry('a','Nord'),entry('b','Sud')])
  await a.job.start()
  const manual={...a.view.rows.find(row=>row.id==='a'),manual:true,title:'Classement privé'}
  await a.job.save([manual])
  const revoked=a.session.entries.shift()
  a.session.revision++
  const from=a.views.length
  await a.job.start(['b'])
  assert.deepEqual(a.view.rows.map(row=>row.id),['b'])
  assert.deepEqual(await a.job.start(['a'],{preview:true}),[])
  await assert.rejects(a.job.save([{...manual,title:'Résultat tardif'}]))
  assert.ok(a.views.slice(from).every(view=>![...view.rows,...view.removed].some(row=>row.id==='a')))
  a.session.entries.push(revoked)
  a.session.revision++
  await a.job.start(['a'])
  assert.equal(a.view.rows.find(row=>row.id==='a').title,manual.title)
  assert.deepEqual(a.errors,[])
})
