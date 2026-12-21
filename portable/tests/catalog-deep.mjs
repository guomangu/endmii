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
