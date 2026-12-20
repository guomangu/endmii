import {createIndex} from '../catalog-views.js'
import assert from 'node:assert/strict'
const lists=Array.from({length:100000},(_,i)=>[{id:i,title:'Film '+i,year:1900+i%100,genre:'Genre '+(i%7),type:'film'}])
const queries=Array.from({length:100},(_,i)=>({groupBy:'genre',filters:{year:i+1900}}))
const start=performance.now()
const index=createIndex(lists)
const built=performance.now()
for(const query of queries){
  const groups=index.view(query)
  assert.equal(groups.flatMap(g=>g.lists).length,1000)
  for(const group of groups) for(const [row] of group.lists) assert.equal(row,lists[row.id][0])
}
console.log({indexMs:built-start,meanViewMs:(performance.now()-built)/100,maxRssKiB:process.resourceUsage().maxRSS,definitionsBytes:Buffer.byteLength(JSON.stringify(queries))})
