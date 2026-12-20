import {createIndex,planPage} from '../catalog-views.js'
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

for(const size of [2999,3000,3001,16000,100000]){
  const start=performance.now()
  const facets=createIndex(lists.slice(0,size))
  const ready=performance.now()
  const groups=facets.view({groupBy:'genre',missing:false})
  const page=planPage(groups.map(g=>({id:g.id,items:g.lists,priority:1})),row=>row)
  const cards=page.flatMap(g=>g.visible)
  assert.equal(page.length,7)
  assert.equal(groups.reduce((sum,g)=>sum+g.lists.length,0),size)
  assert.equal(new Set(cards.map(([row])=>row.id)).size,84)
  console.log(JSON.stringify({size,indexMs:Math.round(ready-start),planMs:Math.round(performance.now()-ready),
    planned:cards.length,genres:page.length,maxRssKiB:process.resourceUsage().maxRSS}))
}
