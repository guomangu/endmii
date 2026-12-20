import {analyzeSteps} from './catalog-engine.js'

// Acknowledge projection pages for back pressure on slow devices. An empty
// request advances one generator step, never a queue of unbounded results.
const entries=[], reuse=new Map()
let iterator
self.onmessage=({data})=>{
  if(data.entries){
    for(const entry of data.entries) entries.push(entry)
    for(const [id,signature] of data.signatures) reuse.set(id,{signature})
    self.postMessage(true)
    return
  }
  iterator??=analyzeSteps(entries,data.roots,data.batch,reuse)
  self.postMessage(iterator.next())
}
