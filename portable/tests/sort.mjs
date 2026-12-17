import test from 'node:test'
import assert from 'node:assert/strict'
import {compareEntries,defaultSort} from '../sort.js'
const rows=['a.mp4','b.avi','c.mkv'].map((name,i)=>({name,id:name[0],modified:i,size:3-i}))
const t=Date.UTC(2026,11,17,12)
const history=new Map([['a',t],['b',t+1000]])
const order=mode=>[...rows].sort(compareEntries(mode,history)).map(e=>e.id).join('')
test('Heures de lecture, puis fichiers jamais ouverts',()=>{
  for(const section of ['Historique','Reprendre','Musique','Images','Vidéos','Documents','Autres'])
    assert.equal(order(defaultSort(section)),'bac')
  assert.equal(order('played-asc'),'abc')
  assert.equal(order(defaultSort('Récents')),'cba')
})
test('Les deux sens de tri',()=>{
  for(const [field,expected] of Object.entries({name:'abc',size:'cba',modified:'abc',type:'bca'})){
    assert.equal(order(field+'-asc'),expected)
    assert.equal(order(field+'-desc'),[...expected].reverse().join(''))
  }
})
