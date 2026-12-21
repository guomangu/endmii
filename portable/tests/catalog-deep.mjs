import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from '../catalog-engine.js'
import {deepFiles} from './deep-fixture.mjs'

test('Coffret mixte dans les deux ordres, OVA autonome et série distincte',()=>{
  for(const files of [deepFiles(),deepFiles().reverse()]){
    const {rows}=analyze(files,['pack'])
    assert.equal(rows.length,5)
    for(const row of rows) assert.equal(row.sagaHint?.anchor,'pack',row.id)
    const ova=rows.find(row=>row.id==='ova')
    assert.equal(ova.type,'film')
    assert.match(ova.title,/the laughing man/i)
    assert.equal(Number(ova.year),2005)
    assert.equal(new Set(rows.map(r=>r.group)).size,3)
    assert.equal(rows.filter(row=>row.type==='series').length,3)
  }
})
test('Le scan du seul sous-dossier ne révèle pas le coffret parent',()=>{
  const {rows}=analyze(deepFiles(),['sac'])
  assert.equal(rows.length,4)
  assert.ok(rows.every(row=>row.sagaHint?.anchor!=='pack'))
})

test('Films datés du coffret mixte sans faux épisode ni reclassement des bandes-annonces',()=>{
  const files=deepFiles().filter(row=>row.folder)
  const films=[
    ['Ghost in the Shell - Innocence',2004],
    ['Ghost in the Shell',1995],
    ['Ghost in the Shell Arise - Border 1 - Ghost Pain',2013]
  ]
  for(const [title,year] of films){
    for(const suffix of ['',' - Trailer']){
      files.push({id:String(year)+suffix,parent:'films',name:title+suffix+' ('+year+' - 720p dual audio).mkv'})
    }
  }
  const {rows}=analyze(files,['pack'])
  const works=rows.filter(row=>row.type==='film')
  assert.equal(works.length,3)
  assert.equal(new Set(works.map(row=>row.group)).size,3)
  assert.ok(!rows.some(row=>row.type==='series'))
  for(const [title,year] of films){
    const row=works.find(row=>row.id===String(year))
    assert.equal(row?.sagaHint?.anchor,'pack',title)
    assert.equal(Number(row.year),year)
    assert.ok(!row.episodes?.length&&row.absolute==null)
    assert.ok(!rows.find(row=>row.id===year+' - Trailer')?.sagaHint)
  }
})
