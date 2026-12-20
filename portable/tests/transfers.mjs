import {test} from 'node:test'
import assert from 'node:assert/strict'
import {S3} from '../s3.js'
import {open} from '../engine.js'
import {exportFiles} from '../export-files.js'

const part=4*1024**2, max=2*1024**4
const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'demo'}
const password='qualification locale'

// Le fichier fermé est immuable tant que close() n’a pas publié le suivant.
function directory(){
  const children=new Map()
  return {
    children,
    async getDirectoryHandle(name){
      if(!children.has(name)) children.set(name,directory())
      return children.get(name)
    },
    async removeEntry(name){children.delete(name)},
    async getFileHandle(name,{create=false}={}){
      if(!children.has(name)){
        if(!create) throw new DOMException(name,'NotFoundError')
        let file=new File([],name)
        children.set(name,{
          async getFile(){return file},
          async createWritable({keepExistingData}={}){
            const parts=keepExistingData?[file]:[]
            return {
              async seek(offset){assert.ok(keepExistingData);assert.equal(offset,file.size)},
              async write(data){parts.push(new Blob([data]))},
              async abort(){},
              async close(){file=new File(parts,name)}
            }
          }
        })
      }
      return children.get(name)
    }
  }
}

async function setup(t,paginate,probe={}){
  const objects=new Map(),storage=new Map(),reads=[],writes=[]
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)??null,removeItem:k=>storage.delete(k)
  }})
  t.after(()=>{
    if(old) Object.defineProperty(globalThis,'localStorage',old)
    else delete globalThis.localStorage
  })
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit,onPage)=>{
    const paths=[...objects.keys()].filter(k=>k.startsWith(prefix))
    if(paginate && onPage && paths.length) await paginate(paths,onPage,reads)
    if(!visit) return paths
    for(const k of paths.reverse()) visit(k,objects.get(k).length)
    return []
  })
  t.mock.method(S3.prototype,'get',async path=>{
    probe.get?.(path)
    reads.push(path)
    return objects.get(path)?.slice()
  })
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    probe.put?.(path)
    if(objects.has(path)) throw Object.assign(new Error(),{code:'exists'})
    writes.push(path)
    objects.set(path,bytes.slice())
  })
  const session=await open(config,password,{create:true})
  return {session,objects,storage,reads,writes}
}

test('Lot logique de 4 Tio, lecture bornée, pause et verrouillage',async t=>{
  const {session,writes}=await setup(t)
  const slices=[]
  const files=['un.bin','deux.bin'].map(name=>({name,size:max,lastModified:1,slice(start,end){
    slices.push([start,end])
    return new Blob([new Uint8Array(end-start)])
  }}))
  await assert.rejects(session.upload('',[{...files[0],size:max+1}]))
  const progress=[]
  let pause=false
  const paused=Promise.withResolvers(),resume=Promise.withResolvers()
  const run=session.upload('',files,undefined,{
    progress(done,total){progress.push([done,total]);pause=true},
    async wait(){if(pause){paused.resolve();await resume.promise}}
  })
  await Promise.race([paused.promise,run])
  assert.ok(progress.length>=1 && progress.length<=2)
  assert.deepEqual(progress[0],[part,2*max])
  assert.ok(slices.length>=1 && slices.length<=2)
  assert.deepEqual(slices[0],[0,part])
  session.lock()
  await assert.rejects(run)
  resume.resolve()
  const written=writes.filter(k=>k.startsWith('data/')).length
  assert.ok(written>=1 && written<=2)
  assert.equal(writes.some(k=>k.startsWith('journal/')),false)
})

test('Coupure, reprise authentifiée après reconnexion et export récursif sans écrasement',async t=>{
  const {session,storage,objects,reads,writes}=await setup(t)
  const bytes=new Uint8Array(part+37).fill(42)
  function source(){
    const file=new File([bytes],'exemple.bin',{lastModified:1})
    Object.defineProperty(file,'webkitRelativePath',{value:'Dossier/exemple.bin'})
    return file
  }
  const cancel=new AbortController()
  await assert.rejects(session.upload('',[source()],undefined,{
    signal:cancel.signal,progress(done){if(done===part) cancel.abort()}
  }),{name:'AbortError'})
  assert.equal(storage.size,1)
  assert.ok(!JSON.stringify([...storage]).includes('exemple.bin'))
  session.lock()
  const next=await open(config,password)
  const first=writes.find(k=>k.startsWith('data/'))
  bytes[0]^=1
  await assert.rejects(next.upload('',[source()]))
  bytes[0]^=1
  objects.get(first)[0]^=1
  await assert.rejects(next.upload('',[source()]))
  objects.get(first)[0]^=1
  assert.ok(next.entries.every(e=>e.folder))
  await next.upload('',[source()])
  assert.equal(storage.size,0)
  assert.equal(writes.filter(k=>k.startsWith('data/')).length,2)
  assert.equal(next.entries.length,2)
  const root=directory(),stop=new AbortController()
  await assert.rejects(exportFiles(next,next.entries,root,{
    signal:stop.signal,progress(done){if(done===part) stop.abort()}
  }),{name:'AbortError'})
  const dir=root.children.get('Dossier'),file=dir.children.get('exemple.bin')
  assert.equal((await file.getFile()).size,part)
  next.lock()
  const reopened=await open(config,password)
  async function replace(){
    const out=await file.createWritable()
    await out.write(bytes.subarray(0,part))
    await out.close()
  }
  bytes[0]^=1
  await replace()
  await assert.rejects(exportFiles(reopened,reopened.entries,root),{code:'exists'})
  bytes[0]^=1
  await replace()
  reads.length=0
  const result=await exportFiles(reopened,reopened.entries,root)
  assert.deepEqual(result,{done:bytes.length,total:bytes.length})
  assert.ok(!reads.includes(first))
  assert.deepEqual(new Uint8Array(await (await file.getFile()).arrayBuffer()),bytes)
  assert.deepEqual([...dir.children.keys()],['exemple.bin'])
  await assert.rejects(exportFiles(reopened,reopened.entries,root),{code:'exists'})
  reopened.lock()
})

test('Export de 4 Tio planifié sans allocation et rejet des noms dangereux',async()=>{
  const entries=['a','b'].map(id=>({id,parent:'',name:id,size:max}))
  const session={view:()=>({entries})}
  const stop=new AbortController()
  const progress=[]
  await assert.rejects(exportFiles(session,entries,directory(),{
    signal:stop.signal,progress(done,total){progress.push([done,total]);stop.abort()}
  }),{name:'AbortError'})
  assert.deepEqual(progress,[[0,max*2]])
  for(const name of ['../fichier','CON','B']){
    entries[0].name=name
    await assert.rejects(exportFiles(session,entries,directory()),{code:name==='B'?'exists':'invalid'})
  }
})

test('Collage chiffré : copie indépendante, déplacement, annulation et réouverture',async t=>{
  const {session,objects,writes}=await setup(t)
  const source=new File([new Uint8Array(part+37).fill(42)],'note.bin',{lastModified:1})
  Object.defineProperty(source,'webkitRelativePath',{value:'Dossier/Sous-dossier/note.bin'})
  await session.upload('',[source])
  await session.mkdir('','Destination')
  const [folder,child,file,dest]=session.entries
  const initial=writes.length
  await assert.rejects(session.paste('move',[folder.id],child.id),{done:0})
  assert.equal(writes.length,initial)
  const progress=[],blocks=[]
  const result=await session.paste('copy',[child.id,folder.id,file.id],dest.id,p=>progress.push(p),{onBlock:p=>blocks.push(p)})
  assert.deepEqual(blocks.map(p=>[p.bytes,p.units,p.work]),[[part,3,5],[part+37,4,5]])
  assert.equal(progress.at(-1).units,5)
  assert.deepEqual(result,{done:3,total:3})
  assert.deepEqual(progress.map(p=>p.done),[0,1,2,3])
  const [copy,sub,duplicate]=session.entries.slice(4)
  assert.equal(copy.parent,dest.id)
  assert.equal(sub.parent,copy.id)
  assert.equal(duplicate.parent,sub.id)
  assert.notEqual(duplicate.id,file.id)
  const path=item=>'data/'+item.id+'/0'
  assert.notDeepEqual(objects.get(path(file)),objects.get(path(duplicate)))
  objects.get(path(file))[0]^=1
  await assert.rejects(session.read(file.id))
  assert.deepEqual(await (await session.read(duplicate.id)).arrayBuffer(),await source.arrayBuffer())
  objects.get(path(file))[0]^=1
  const before=writes.length
  assert.deepEqual(await session.paste('move',[folder.id,child.id],dest.id),{done:1,total:1})
  assert.equal(writes.length,before+1)
  assert.match(writes.at(-1),/^journal\//)
  const stop=new AbortController()
  await assert.rejects(session.paste('copy',[folder.id],'',({done})=>{
    if(done===1) stop.abort()
  },{signal:stop.signal}),{name:'AbortError',done:1,total:3})
  const snapshot=session.entries
  session.lock()
  await assert.rejects(session.paste('copy',[file.id],''),{done:0})
  const reopened=await open(config,password)
  assert.deepEqual(reopened.entries,snapshot)
  assert.equal(reopened.entries.find(e=>e.id===folder.id).parent,dest.id)
  assert.equal(reopened.entries.find(e=>e.id===folder.id).name,'Dossier (2)')
  assert.deepEqual(await (await reopened.read(file.id)).arrayBuffer(),await source.arrayBuffer())
  reopened.lock()
})

test('Une reprise de lecture ou un favori concurrent ne bloque pas la copie',async t=>{
  const {session}=await setup(t)
  await session.upload('',[new File(['abc'],'a.txt'),new File(['def'],'b.txt')])
  const [a,b]=session.entries
  const concurrent=[]
  const result=await session.paste('copy',[a.id,b.id],'',({done})=>{
    if(done===0) concurrent.push(session.favorite(a.id,true))
    if(done===1) concurrent.push(session.resume(b.id,12))
  })
  await Promise.all(concurrent)
  assert.deepEqual(result,{done:2,total:2})
  assert.equal(session.entries.length,4)
  assert.ok(session.entries.find(e=>e.id===a.id).favorite)
  assert.equal(session.entries.find(e=>e.id===b.id).resume,12)
  session.lock()
})

test('Navigation par dossier, index global isolé et invalidation',async t=>{
  const {session,objects,reads}=await setup(t)
  const root=await session.mkdir('','Photos')
  const inner=await session.mkdir(root,'Été')
  const leaf=await session.mkdir(inner,'Plage')
  await session.tags(leaf,['mer'])
  const start=reads.length
  const top=session.folderView()
  assert.deepEqual(top.entries.map(e=>e.id),[root])
  assert.deepEqual(top.tags,['mer'])
  assert.equal(top.childCounts.get(root),1)
  top.entries[0].name='altéré'
  const detail=session.folderView(inner)
  assert.deepEqual(detail.trail.map(e=>e.name),['Photos','Été'])
  assert.deepEqual(detail.entries.map(e=>e.id),[leaf])
  assert.equal(session.folderView('absent').parent,'')
  assert.equal(reads.length,start)
  const all=await session.refresh()
  all[2].tags.length=0
  session.view().entries[0].name='altéré'
  assert.deepEqual(session.entries.map(e=>e.name),['Photos','Été','Plage'])
  assert.deepEqual(session.folderView(inner).entries[0].tags,['mer'])
  const second=await open(config,password)
  await second.mkdir(inner,'Autre')
  second.lock()
  assert.equal(session.folderView(inner).entries.length,1)
  await session.refresh()
  assert.equal(session.folderView(inner).entries.length,2)
  await session.paste('move',[leaf],'')
  assert.equal(session.folderView(inner).entries.length,1)
  objects.delete('journal/'+root)
  await assert.rejects(session.refresh())
  assert.equal(session.folderView().entries.length,2)
  session.lock()
  assert.throws(()=>session.folderView())
  assert.deepEqual(session.entries,[])
})

test('Ouverture : lectures authentifiées pendant la pagination, refus de la dernière page',async t=>{
  let fail=false
  const {session}=await setup(t,async(paths,page,reads)=>{
    const start=reads.length
    page(1,paths.slice(0,1))
    await new Promise(resolve=>setImmediate(resolve))
    assert.ok(reads.slice(start).includes(paths[0]))
    if(fail) throw new Error('page refusée')
    page(paths.length,paths.slice(1))
  })
  for(let i=0;i<15;i++) await session.mkdir('','dossier '+i)
  const visible=[]
  const reopened=await open(config,password,{onFolder:f=>visible.push(f)})
  assert.equal(visible.length,15)
  assert.deepEqual(Object.keys(visible[0]).sort(),['id','name','parent'])
  assert.deepEqual(reopened.entries,session.entries)
  reopened.lock()
  fail=true
  await assert.rejects(open(config,password),/page refusée/)
  session.lock()
})

test('Ouverture : LIST et GET requis, concurrence bornée sur bureau et mobile',async t=>{
  const {session,objects}=await setup(t)
  for(let i=0;i<36;i++) await session.mkdir('','dossier '+i)
  session.lock()
  let desktop=true,active=0,peak=0,denied=''
  const previous=Object.getOwnPropertyDescriptor(globalThis,'matchMedia')
  Object.defineProperty(globalThis,'matchMedia',{configurable:true,value:()=>({matches:desktop})})
  t.after(()=>{
    if(previous) Object.defineProperty(globalThis,'matchMedia',previous)
    else delete globalThis.matchMedia
  })
  const paths=[...objects.keys()].filter(k=>k.startsWith('journal/'))
  const seen=new Set()
  S3.prototype.get.mock.mockImplementation(async path=>{
    if(path===denied) throw new Error('GET refusé')
    if(path.startsWith('journal/')){
      seen.add(path)
      peak=Math.max(peak,++active)
      await new Promise(resolve=>setTimeout(resolve,10))
      active--
    }
    return objects.get(path)?.slice()
  })
  for(const wide of [true,false]){
    desktop=wide
    peak=0
    seen.clear()
    const opened=await open(config,password)
    assert.equal(opened.entries.length,36)
    assert.deepEqual(seen,new Set(paths))
    assert.ok(peak>1 && peak<=(wide?16:8))
    opened.lock()
  }
  denied=paths[0]
  await assert.rejects(open(config,password),/GET refusé/)
  denied='account.key'
  await assert.rejects(open(config,password),/GET refusé/)
  denied=''
  S3.prototype.list.mock.mockImplementation(async()=>{throw new Error('LIST refusé')})
  await assert.rejects(open(config,password),/LIST refusé/)
})

test('Recherche en session · projection, tags, isolation et verrouillage',async t=>{
  const {session}=await setup(t)
  await session.mkdir('','Été')
  const [folder]=session.entries
  await session.mkdir(folder.id,'Autre')
  assert.equal(session.searchView('foret').entries.length,0)
  await session.tags(folder.id,['Forêt'])
  const result=session.searchView('foret')
  assert.equal(result.entries[0].id,folder.id)
  assert.equal('profiles' in result,false)
  assert.equal('secret' in result.entries[0],false)
  result.entries[0].tags.length=0
  assert.deepEqual(session.searchView('ete').entries[0].tags,['Forêt'])
  assert.equal(session.searchView('autre',folder.id).parent,folder.id)
  await session.tags(folder.id,[])
  assert.equal(session.searchView('foret').entries.length,0)
  session.lock()
  assert.throws(()=>session.searchView('ete'))
})

test('Copie · un GET anticipé, échec différé sans publication',async t=>{
  // The session binds its guarded reads on opening. Arm the fixture
  // only after creating the source so the trace covers the copy alone.
  const probe={},events=[]
  const {session,writes}=await setup(t,undefined,probe)
  await session.upload('',[new File([new Uint8Array(2*part+5)],'source.bin')])
  const [file]=session.entries
  probe.get=path=>{
    if(path.startsWith('data/')){
      events.push('GET '+path.split('/').pop())
      if(path.endsWith('/1')) throw Error('Lecture interrompue')
    }
  }
  probe.put=path=>{
    if(path.startsWith('data/')) events.push('PUT '+path.split('/').pop())
  }
  const before=writes.length
  await assert.rejects(session.paste('copy',[file.id],''),{done:0})
  assert.deepEqual(events,['GET 0','GET 1','PUT 0'])
  assert.equal(writes.slice(before).some(path=>path.startsWith('journal/')),false)
  assert.deepEqual(session.entries,[file])
  session.lock()
})

test('Dossier natif, inventaire strict avant écriture et lecture par plages',async t=>{
  const {session,writes}=await setup(t)
  const slices=[]
  const file={name:'été.bin',webkitRelativePath:'🎵/sous/été.bin',size:part+7,lastModified:1,
    slice(start,end){
      slices.push([start,end])
      return {async arrayBuffer(){return new ArrayBuffer(end-start)}}
    }}
  const directories=['🎵','🎵/sous','🎵/vide']
  const before=writes.length
  assert.deepEqual(session.planDirectory('',[file],directories),{root:'🎵',folders:3,bytes:part+7,count:1})
  assert.equal(session.planDirectory('',Array.from({length:10001},(_,i)=>({...file,name:'f'+i+'.bin',webkitRelativePath:'🎵/f'+i+'.bin'}))).count,10001)
  assert.throws(()=>session.planDirectory('',[{...file,size:max+1}]),/2 Tio/)
  for(const path of ['',file.name,'/été.bin','🎵/../été.bin','🎵//été.bin','C:/été.bin',
    '🎵/autre','🎵/a\\b/été.bin','🎵/'.repeat(64)+file.name]){
    await assert.rejects(session.upload('',[{...file,webkitRelativePath:path}],undefined,{directories:[]}))
  }
  for(const extra of [['Autre'],['🎵/é','🎵/é'],['🎵','🎵'],[file.webkitRelativePath]]){
    await assert.rejects(session.upload('',[file],undefined,{directories:extra}))
  }
  assert.equal(writes.length,before)
  assert.deepEqual(slices,[])
  await session.upload('',[file],undefined,{directories})
  assert.deepEqual(slices,[[0,part],[part,part+7]])
  const entries=session.entries
  const root=entries.find(e=>e.name==='🎵')
  assert.equal(entries.length,4)
  assert.equal(entries.find(e=>e.name==='vide').parent,root.id)
  assert.equal(entries.find(e=>e.name==='sous').parent,root.id)
  assert.equal(entries.find(e=>e.name===file.name).parent,entries.find(e=>e.name==='sous').id)
})

test('Dossiers vides, reprise interrompue et isolation des racines homonymes',async t=>{
  const {session,storage}=await setup(t)
  const directories=['racine','racine/a','racine/a/b']
  const cancel=new AbortController()
  await assert.rejects(session.upload('',[],undefined,{directories,signal:cancel.signal,
    wait(){if(session.entries.length===1) cancel.abort()}}))
  assert.equal(session.entries.length,1)
  await session.upload('',[],undefined,{directories})
  assert.equal(session.entries.length,3)
  assert.equal(storage.size,0)
  const {uploadDrop}=await import('../transfers.js')
  const folder=(name,children=[])=>({isDirectory:true,name,createReader(){
    let batch=children
    return {readEntries(ok){ok(batch);batch=[]}}
  }})
  await uploadDrop(session,'',[folder('racine',[folder('vide'),new File(['test'],'note.txt')])])
  const entries=session.entries
  assert.equal(entries.filter(e=>e.name==='racine').length,1)
  assert.equal(entries.find(e=>e.name==='vide').parent,entries.find(e=>e.name==='note.txt').parent)
  assert.equal(entries.find(e=>e.name==='vide').parent,entries.find(e=>e.name==='a').parent)
})

test('Suppression distante de la destination après sélection, aucun envoi',async t=>{
  const {session,writes}=await setup(t)
  const parent=await session.mkdir('','Cible')
  const directories=['Vide']
  session.planDirectory(parent,[],directories)
  const other=await open({...config,reference:session.reference},password)
  await other.trashEntries([parent],async()=>true)
  other.lock()
  const before=writes.length
  await assert.rejects(session.upload(parent,[],undefined,{directories}),/Destination modifiée/)
  assert.equal(writes.length,before)
})

test('GTK · reprise chiffrée par profil après redémarrage du contexte éphémère',async t=>{
  const {session,storage,writes}=await setup(t)
  const state=new Map(), profile='f'.repeat(64)
  globalThis.guuuLocalState=async(op,key,value)=>{
    assert.match(key,new RegExp('^guuu[.]upload[.]v1[.]'+profile+'[.][a-f0-9]{64}[.][a-f0-9]{64}$'))
    if(op==='set') state.set(key,value)
    else if(op==='remove') state.delete(key)
    else if(op==='get') return state.get(key)??null
    else assert.fail()
    return true
  }
  t.after(()=>delete globalThis.guuuLocalState)
  session.bindUploadProfile(profile)
  const file=new File([new Uint8Array(part+7)],'privé.bin',{lastModified:1})
  Object.defineProperty(file,'webkitRelativePath',{value:'Essai/privé.bin'})
  const stop=new AbortController()
  await assert.rejects(session.upload('',[file],undefined,{directories:['Essai'],signal:stop.signal,
    progress(done){if(done===part)stop.abort()}}),{name:'AbortError'})
  assert.equal(state.size,1)
  assert.equal(storage.size,0)
  assert.ok(!JSON.stringify([...state]).includes('privé.bin'))
  session.lock()
  const next=await open(config,password)
  next.bindUploadProfile(profile)
  await next.upload('',[file],undefined,{directories:['Essai']})
  assert.equal(state.size,0)
  assert.equal(writes.filter(k=>k.startsWith('data/')).length,2)
  assert.equal(next.entries.length,2)
  next.lock()
})

test('GTK · un fichier vide disparu après inventaire ne doit pas être publié',async t=>{
  const {session}=await setup(t)
  let changed=true,checks=0
  const source={name:'vide.bin',webkitRelativePath:'Dossier/vide.bin',size:0,
    slice(start,end){
      assert.deepEqual([start,end],[0,0])
      return {async arrayBuffer(){
        checks++
        if(changed) throw new Error('Source modifiée.')
        return new ArrayBuffer(0)
      }}
    }}
  const importEmpty=()=>session.upload('',[source],undefined,{directories:['Dossier']})
  await assert.rejects(importEmpty(),/Source modifiée/)
  assert.equal(session.entries.filter(entry=>!entry.folder).length,0)
  changed=false
  await importEmpty()
  assert.equal(checks,2)
  assert.equal(session.entries.length,2)
  assert.equal(session.entries.find(entry=>!entry.folder).size,0)
  session.lock()
})

test('Import suspendu dans le moteur, lecture, ZIP et dossier de 10 Mio indépendants',{timeout:30000},async t=>{
  const {TransferQueue}=await import('../transfers.js')
  const {exportZip}=await import('../zip-export.js')
  const {session}=await setup(t)
  const bytes=new Uint8Array(1024**2).fill(42)
  const files=Array.from({length:10},(_,i)=>{
    const file=new File([bytes],i+'.bin')
    Object.defineProperty(file,'webkitRelativePath',{value:'lot/'+file.name})
    return file
  })
  await session.upload('',files)
  const known=session.entries.find(e=>e.name==='0.bin')
  const folder=session.entries.find(e=>e.name==='lot')
  const paused=Promise.withResolvers(),finished=Promise.withResolvers(),copied=Promise.withResolvers()
  const queue=new TransferQueue(job=>{
    if(job.state==='failed') finished.reject(new Error(job.report))
    if(job.state==='complete' && job.label==='B') finished.resolve()
    if(job.state==='complete' && job.label==='copie') copied.resolve()
  })
  t.after(()=>{queue.close();session.lock()})
  let a
  a=queue.enqueue('A',async control=>{
    await Promise.resolve()
    return session.upload('',[new File([bytes],'a.bin')],undefined,{...control,wait:async()=>{
      if(a.state==='running' && !a.once){a.once=true;a.toggle();paused.resolve()}
      await control.wait()
    }})
  },null,{kind:'import'})
  await Promise.race([paused.promise,finished.promise])
  const b=queue.enqueue('B',control=>session.upload('',[new File([bytes],'b.bin')],undefined,control),null,{kind:'import'})
  let zip
  queue.enqueue('ZIP',async control=>{zip=await exportZip(session,[known],control)},null,{kind:'zip'})
  const root=directory()
  queue.enqueue('copie',control=>exportFiles(session,[folder],root,control),null,{kind:'export'})
  await Promise.race([copied.promise,finished.promise])
  assert.deepEqual([a.state,b.state],['paused','queued'])
  assert.deepEqual(new Uint8Array(await (await session.read(known.id)).arrayBuffer()),bytes)
  assert.deepEqual(new Uint8Array(await zip.slice(35,35+bytes.length).arrayBuffer()),bytes)
  for(const file of files){
    const output=await root.children.get('lot').children.get(file.name).getFile()
    assert.deepEqual(new Uint8Array(await output.arrayBuffer()),bytes)
  }
  a.toggle()
  await finished.promise
  assert.equal(a.state,'complete')
  assert.equal(session.entries.length,13)
})
