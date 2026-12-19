import test from 'node:test'
import assert from 'node:assert/strict'
import {S3} from '../s3.js'
import {open} from '../engine.js'

const config={url:'https://bucket.example.invalid',region:'eu-west-1',username:'alice',accessKey:'AKIA',secretKey:'SECRET'}
const password='mot-de-passe-long-12'

async function setup(t){
  const objects=new Map(), storage=new Map()
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k,v)=>storage.set(k,String(v)),
    getItem:k=>storage.get(k)??null,
    removeItem:k=>storage.delete(k)
  }})
  t.after(()=>{
    if(old) Object.defineProperty(globalThis,'localStorage',old)
    else delete globalThis.localStorage
  })
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit,onPage)=>{
    const paths=[...objects.keys()].filter(k=>k.startsWith(prefix)).sort()
    if(onPage && paths.length) onPage(paths.length,paths,paths.map(k=>objects.get(k).length),paths.map(k=>'"'+k+'"'))
    if(!visit) return paths
    for(const k of paths.reverse()) visit(k,objects.get(k).length)
    return []
  })
  t.mock.method(S3.prototype,'get',async path=>objects.get(path)?.slice())
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    if(objects.has(path)) throw Object.assign(new Error(),{code:'exists'})
    objects.set(path,bytes.slice())
  })
  return open(config,password,{create:true})
}

function makeFile(relPath,text='hello'){
  const data=new TextEncoder().encode(text)
  return {
    name:relPath.split('/').at(-1),
    webkitRelativePath:relPath,
    size:data.length,
    lastModified:100,
    type:'text/plain',
    slice(start,end){ return new Blob([data.subarray(start,end)]) }
  }
}

test('Import d’un dossier homonyme fusionne dans le dossier existant sans doublon',async t=>{
  const session=await setup(t)
  await session.upload('',[makeFile('Photos/a.txt','1')])
  const firstFolder=session.entries.find(e=>e.folder && e.name==='Photos')
  assert.ok(firstFolder)

  // Second upload of another file inside "Photos" -> must merge into firstFolder!
  await session.upload('',[makeFile('Photos/b.txt','2')])
  const folders=session.entries.filter(e=>e.folder && e.name==='Photos')
  assert.equal(folders.length,1,'Aucun dossier Photos en double ne doit être créé')
  assert.equal(folders[0].id,firstFolder.id)
  const files=session.entries.filter(e=>!e.folder && e.parent===firstFolder.id).map(e=>e.name).sort()
  assert.deepEqual(files,['a.txt','b.txt'])
})

test('Copier-coller d’un dossier vers une destination contenant déjà ce dossier fusionne récursivement',async t=>{
  const session=await setup(t)
  const srcRoot=await session.mkdir('','Source')
  const dstRoot=await session.mkdir('','Dest')
  await session.upload(srcRoot,[makeFile('Films/a.txt','from-src'),makeFile('Films/b.txt','only-src')])
  await session.upload(dstRoot,[makeFile('Films/a.txt','from-dst'),makeFile('Films/c.txt','only-dst')])

  const srcFilms=session.entries.find(e=>e.folder && e.parent===srcRoot && e.name==='Films')
  const dstFilms=session.entries.find(e=>e.folder && e.parent===dstRoot && e.name==='Films')
  assert.ok(srcFilms && dstFilms)

  // Copy Source/Films into Dest -> must merge into Dest/Films!
  await session.paste('copy',[srcFilms.id],dstRoot)
  const dstFolders=session.entries.filter(e=>e.folder && e.parent===dstRoot && e.name==='Films')
  assert.equal(dstFolders.length,1,'Un seul dossier Films dans Dest après fusion')
  const mergedFiles=session.entries.filter(e=>!e.folder && e.parent===dstFilms.id).map(e=>e.name).sort()
  assert.deepEqual(mergedFiles,['a (2).txt','a.txt','b.txt','c.txt'])
})

test('mkdir sur un dossier homonyme existant réutilise son identifiant sans créer de doublon',async t=>{
  const session=await setup(t)
  const id1=await session.mkdir('','Documents')
  const id2=await session.mkdir('','documents')
  assert.equal(id1,id2)
  assert.equal(session.entries.filter(e=>e.folder).length,1)
})

test('Upload d’un fichier similaire déjà présent (même dossier, nom et taille) est ignoré',async t=>{
  const session=await setup(t)
  await session.upload('',[makeFile('Photos/vacances.txt','contenu-123')])
  assert.equal(session.entries.filter(e=>!e.folder).length,1)
  const beforeRev=session.revision

  // Second upload of a similar file (same folder, same name, same size) -> skipped!
  await session.upload('',[makeFile('Photos/vacances.txt','contenu-123')])
  assert.equal(session.entries.filter(e=>!e.folder).length,1)
  assert.equal(session.revision,beforeRev)
})
