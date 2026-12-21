// Execute against the extracted RC29 web client, never a production profile.
import {pathToFileURL} from 'node:url'
import {readdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {createMemoryIndexBackend} from '../local-index.js'
import {createCatalog} from '../catalog-store.js'
const dir=process.argv[2]
const file=(await readdir(dir)).find(name=>name.endsWith('-catalog-store.js'))
const legacy=await import(pathToFileURL(dir+'/'+file))
const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
const pages=new Map()
const remote={list:prefix=>[...pages.keys()].filter(k=>k.startsWith(prefix)).reverse(),get:id=>pages.get(id),put:(id,data)=>pages.set(id,data)}
const open=(factory,profileId)=>factory({access:'owner',signal:new AbortController().signal,hasEntry:id=>id==='a'},
  key,{profileId,prefix:'synthetic',origin:'localhost'},remote,createMemoryIndexBackend())
const old=await open(legacy.createCatalog,'legacy')
const current=await open(createCatalog,'current')
const original={id:'a',title:'Orbite',type:'film',group:'f'}
await old.save([original],{})
await old.sync()
assert.deepEqual((await current.sync()).rows,[original])
const changed={...original,collectionIndex:2,tags:{genre:['SF']},exclusions:{studio:['A']}}
await current.save([changed],{})
await current.sync({shared:true})
assert.deepEqual((await old.sync()).rows,[changed])
const watched={...changed,watched:true}
await old.save([watched],{})
await old.sync()
assert.deepEqual((await current.sync()).rows,[watched])
old.close()
current.close()
console.log('RC29 → V2 → RC29 → V2 · tags, exclusions et progression conservés')
