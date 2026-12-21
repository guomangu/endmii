import test from 'node:test'
import assert from 'node:assert/strict'
import {scanSummary} from '../catalog-summary.js'

test('Le bilan distingue dossiers, saisons partagées, annexes et fichiers sans identité',()=>{
  const folders=['root','s1','s2','empty','sample.trickplay','private','inner','bonus']
  const index=new Map(folders.map(id=>[id,{id,name:id,folder:true,parent:id==='root'?'':id==='inner'?'s1':'root'}]))
  const rows=['inner','s2','private','bonus','s1',''].map((parent,i)=>({
    parent,type:i===3?'bonus':i===4?'unknown':'series',id:'f'+i,name:'f'+i+'.mkv',group:'one',title:'Aube'
  }))
  for(const row of rows) index.set(row.id,row)
  const result=scanSummary(rows,index,['root'],file=>file.id!=='private',true)
  assert.deepEqual([result.files,result.works,result.series,result.unknown,result.bonus],[4,1,1,1,1])
  assert.deepEqual([...result.folders.keys()],['s1','s2','empty','sample.trickplay','bonus'])
  assert.deepEqual([...result.folders.values()].map(part=>part.files),[2,1,0,0,1])
})
