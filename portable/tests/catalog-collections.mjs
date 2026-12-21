import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from '../catalog-engine.js'
import {projectPage} from '../catalog-page.js'
import {automaticIdentity} from '../catalog-batch.js'

function collection(name,paths){
  const files=[{id:'root',name,parent:'',folder:true}]
  for(const path of paths){
    let parent='root'
    const parts=path.split('/')
    for(const [i,name] of parts.entries()){
      const id=String(files.length)
      files.push({id,parent,name,folder:i<parts.length-1})
      parent=id
    }
  }
  const rows=analyze(files).rows
  const sagas=projectPage(rows.map(r=>[r])).families.find(f=>f.id==='saga')?.groups||[]
  return {rows,sagas}
}

for(const [name,label] of [
  ['[ Torrent9.cz ] Harry Potter Saga MULTI 1080p SubZero','Harry Potter'],
  ['[ Torrent911.cc ] The Hunger Games Integral (2012-2015) VF2-ENG','The Hunger Games'],
  ['[ www.Torrent9.Red ] Twilight La Saga Complete 2008-2012','Twilight'],
  ['[ www.Torrent9.EC ] Jurassic Park Quadrilogie 1080p','Jurassic Park'],
  ['[ Torrent911.io ] Pentalogie La planete des singes 1080p x264 ac3 mHDgz','La planete des singes'],
  ['Integrale Transformer 1080p X264 AC3-mHDgz','Transformer'],
  ['[ Torrent911.com ] Terminator Intégrale','Terminator'],
  ['[ OxTorrent.com ] Star.Wars.Hexalogie.1977-2005.MULTi.1080p.BluRay.x264-LOST','Star Wars'],
  ['james bond - intégrale des 26 films (1962 - 2015)','james bond'],
  ['The Pixar-Disney Animations Collection (1995-2024)','The Pixar-Disney Animations'],
  ['[ Torrent911.com ] Walt Disney - Intégrale de 95 Animations de 1937 à 2007 DVDRIP AVI MPEG FR Diablo','Walt Disney']
]){
  test('Collection locale · '+label,()=>{
    const {rows,sagas}=collection(name,['Zénith.2002.mkv','Aube.2001.mkv'])
    assert.equal(sagas.length,1)
    assert.equal(sagas[0].label.toLowerCase(),label.toLowerCase())
    assert.equal(sagas[0].local,true)
    assert.deepEqual(sagas[0].items.map(([r])=>r.title),['Aube','Zénith'])
    for(const row of rows){
      assert.equal(row.editorial,undefined)
      assert.equal(automaticIdentity(row)?.term,row.title)
    }
  })
}
for(const suffix of ['.mkv','/video.mkv']){
  test('Ordre local sans année ni preuve internet · '+suffix,()=>{
    const {rows,sagas}=collection('Marvel',['02 Thor'+suffix,'01 Iron Man'+suffix])
    assert.equal(sagas.length,1)
    assert.equal(sagas[0].label,'Marvel')
    assert.deepEqual(sagas[0].items.map(([r])=>r.title),['Iron Man','Thor'])
    for(const row of rows){
      assert.equal(row.year==null,true)
      assert.equal(automaticIdentity(row),undefined)
    }
  })
}
test('Aucune requête fondée sur un nom personnel ou un titre absent',()=>{
  const {rows}=collection('Marvel',['01 Famille (2001)/video.mkv','02 Vacances (2002)/video.mkv','video.mkv'])
  for(const row of rows) assert.equal(automaticIdentity(row),undefined)
  assert.ok(rows.every(r=>r.title!=='Marvel'))
})

test('Les captures numérotées restent personnelles dans une collection',()=>{
  const {rows}=collection('Exemple Collection',['01 - VID_20200101.mkv','02 - IMG_20220402 (2022).mp4'])
  for(const row of rows){
    assert.equal(row.personal,true)
    assert.equal(row.sagaHint,undefined)
    assert.equal(automaticIdentity(row),undefined)
  }
})

test('95 vidéos · distinguer un titre local, un film daté et un simple numéro',()=>{
  const folder='[ Torrent911.com ] Walt Disney - Intégrale de 95 Animations de 1937 à 2007 DVDRIP AVI MPEG FR Diablo'
  for(const style of ['number','date','only']){
    const paths=Array.from({length:95},(_,i)=>{
      const title=style==='only'?'':' - Aventure '+(i+1)
      const date=style==='date'?' ('+(1937+i%70)+')':''
      return String(i+1).padStart(2,'0')+title+date+'.avi'
    })
    const {rows,sagas}=collection(folder,paths)
    assert.equal(sagas[0].items.length,95)
    assert.equal(rows.filter(row=>row.review).length,style==='only'?95:0)
    assert.equal(rows.filter(row=>automaticIdentity(row)).length,style==='date'?95:0)
  }
})
