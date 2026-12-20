import {analyzeSteps} from './catalog-engine.js'

// Demand-driven, one result batch outstanding at most.
let entries=[], iterator
self.onmessage=({data})=>{
  if(data.entries){
    for(const entry of data.entries) entries.push(entry)
    return
  }
  if(!iterator) iterator=analyzeSteps(entries,data.roots,data.batch)
  self.postMessage(iterator.next())
}
