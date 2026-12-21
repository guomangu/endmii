import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {artworkView,videoPosters} from '../catalog-art.js'
import {refreshSource} from '../catalog-job.js'
import {technicalLabels} from '../catalog-technical.js'

test('Une seule observation, quatre lectures, retour depuis le cache et retrait des cartes',async t=>{
  let callback,instances=0,reads=0,shown=0
  const awaiting=[]
  const controller=new AbortController()
  const original={IntersectionObserver:globalThis.IntersectionObserver,Image:globalThis.Image}
  t.after(()=>{controller.abort();Object.assign(globalThis,original)})
  globalThis.IntersectionObserver=class {
    constructor(fn,options){callback=fn;instances++;assert.match(options.rootMargin,/540px/)}
    observe(){}
    disconnect(){}
    unobserve(){}
  }
  globalThis.Image=class{
    style={}
    async decode(){}
    remove(){shown--}
  }
  const art=artworkView({signal:controller.signal,hasEntry:()=>true},null,()=>async()=>{
    reads++
    await new Promise(resolve=>awaiting.push(resolve))
    return new Blob(['jpeg'])
  })
  const nodes=Array.from({length:12},(_,id)=>{
    const node={tagName:'B',isConnected:true,prepend(){shown++},querySelectorAll:()=>[]}
    art.show(node,{id},'source')
    return node
  })
  const show=(nodes,isIntersecting)=>callback(nodes.map(target=>({target,isIntersecting})))
  assert.equal(instances,1)
  assert.equal(reads,0)
  show(nodes.slice(0,8),true)
  assert.equal(reads,4)
  show(nodes.slice(4,8),false)
  awaiting.forEach(resolve=>resolve())
  await tick()
  assert.equal(shown,4)
  show(nodes.slice(0,4),false)
  assert.equal(shown,0)
  show([nodes[0]],true)
  await tick()
  assert.equal(shown,1)
  art.release(nodes[0])
  assert.equal(shown,0)
  assert.equal(reads,4)
})

test('Affiche voisine unique, même dossier, propriétaire et droits à jour',()=>{
  const video={id:'v',parent:'p',type:'film',name:'2019.Toy.Story.4.mkv'}
  const image={id:'i',parent:'p',name:'2019.toy.story.4-poster.JPG',size:1024}
  const index=new Map([['v',video],['i',image]])
  const session={access:'owner',chunks(){},revision:1,hasEntry:id=>index.has(id)}
  const poster=videoPosters(session,()=>index,()=>false)
  assert.ok(poster(video))
  session.access='guest'
  assert.equal(poster(video),undefined)
  session.access='owner'
  index.set('j',{...image,id:'j'})
  session.revision++
  assert.equal(poster(video),undefined)
  image.parent='other'
  index.delete('j')
  session.revision++
  assert.equal(poster(video),undefined)
})

test('Les mesures expirent avec la source, une piste sans langue reste inconnue',()=>{
  const row={id:'a',name:'Film.720p.VOSTFR.mkv',revision:1,size:80000,type:'film'}
  const prev={...row,technical:{version:1,width:1920,audio:['fra','und'],subtitles:['eng']}}
  assert.deepEqual(technicalLabels(refreshSource(prev,{...row})),{quality:'1080p',languages:['Audio · français','Sous-titres · anglais']})
  assert.equal(refreshSource(prev,{...row,revision:2}).technical,undefined)
})
