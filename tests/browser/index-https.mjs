import assert from 'node:assert/strict'
import {withStore} from './synthetic-https.mjs'

await withStore(async ({newPage,config,stats,protocol,delayMs})=>{
  async function measure(page,phase){
    const before=stats()
    const result=await page.evaluate(async ({phase,config})=>{
      const {open}=await import('./engine.js')
      const start=performance.now()
      if(phase==='build'){
        let denied=false
        try { await window.session.buildJournalIndex(()=>{}) }
        catch(error){ denied=error.message.includes('Droits uniformes') }
        if(!denied) throw Error('Publication sans preuve de périmètre')
      }else{
        window.session=await open(config,config.password)
      }
      const elapsedMs=Math.round(performance.now()-start)
      const {entries,indexedEvents}=window.session
      if(phase!=='cold')window.session.lock()
      return {elapsedMs,entries,indexedEvents}
    },{phase,config})
    const after=stats()
    const {entries,...summary}=result
    for(const key of ['get','journalGet','pre','put','missing'])summary[key]=after[key]-before[key]
    summary.pages=after.pages.slice(before.pages.length)
    console.log({protocol,delayMs,phase,...summary})
    assert.equal(entries.length,1405)
    assert.equal(summary.missing,0)
    return {entries,...summary}
  }
  const first=await newPage()
  const cold=await measure(first,'cold')
  assert.deepEqual(cold.pages,[1000,405])
  assert.equal(cold.journalGet,1405)
  assert.equal(cold.put,0)
  const build=await measure(first,'build')
  assert.equal(build.put,0)
  assert.deepEqual(build.entries,cold.entries)
  await first.close()
  const warm=await measure(await newPage(),'fresh')
  assert.deepEqual(warm.pages,[1000,405])
  assert.deepEqual(warm.entries,cold.entries)
  assert.equal(warm.indexedEvents,0)
  assert.equal(warm.put,0)
  assert.equal(warm.journalGet,1405)
},{index:true})
