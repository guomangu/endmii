import test from 'node:test'
import assert from 'node:assert/strict'
import {centerGroups} from '../catalog-centers.js'

const rows=[
  {id:'root',name:'Animés',folder:true},
  {id:'hx',name:'Hunter x Hunter (2011)',folder:true,parent:'root'},
  {id:'season',name:'Saison 1',parent:'hx',folder:true},
  ...[1,2,3].map(n=>({id:'s'+n,parent:'season',name:'Hunter x Hunter S01E0'+n+'.mkv',size:9000})),
  {id:'audio',name:'Soleil levant.mp3',size:500},
  {id:'img',name:'Plage.jpg',modified:Date.UTC(2020,5,1)},
  {id:'gone',name:'Autre.jpg',trash:true},
  {id:'hidden',name:'Privé.jpg'},
  {id:'removed',name:'Exclu.jpg'}
]
const index=new Map(rows.map(row=>[row.id,row]))
const select=(name,known=new Map())=>centerGroups(name,index,known,[{id:'removed'}],r=>r.id!=='hidden',()=>true)

test('Les épisodes restent groupés dans le centre Vidéos même avant analyse',async()=>{
  const videos=await select('Vidéos')
  assert.equal(videos.size,1)
  assert.deepEqual([...videos.values()][0].map(r=>r.id),['s1','s2','s3'])
})
test('Les décisions locales et la séparation des types sont conservées',async()=>{
  const row={...index.get('audio'),group:'manual',type:'music',manual:true,title:'Titre choisi'}
  const music=await select('Musique',new Map([['audio',row]]))
  assert.equal(music.size,1)
  assert.equal(music.get('manual')[0],row)
  const images=await select('Images')
  assert.equal(images.size,1)
  assert.equal(images.get('drive:img')[0].year,2020)
})
