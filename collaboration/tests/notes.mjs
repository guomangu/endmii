// One document per group. Only the outage is shared across the six runs.
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {fixture,renew,verifyNotes} from './load-pg.mjs'
import {link} from './note-http.mjs'
import {notes} from './load-clients.mjs'

let phase='initialisation'
async function run(){
  assert.equal(process.argv.length,4)
  assert(['--notes','--notes-long'].includes(process.argv[3]))
  const long=process.argv[3]==='--notes-long'
  const groups=await fixture(true)
  assert.deepEqual(groups.map(g=>g.length),[1,5,20,1,5,20])
  const network=link(groups)
  const fleet=notes(groups,network)
  try{
    await network.start()
    phase='mesures'
    await fleet.warm()
    phase='coupure'
    await network.cut()
    const start=performance.now()
    const minimum=long?600000:1000
    console.log('Relais arrêté · coupure minimale (ms)',minimum)
    await fleet.offline()
    // Use a monotonic deadline even if a timer fires early.
    while(performance.now()-start<minimum)await wait(Math.ceil(minimum-(performance.now()-start)))
    const outageMs=Math.floor(performance.now()-start)
    assert(outageMs>=minimum)
    phase='sessions'
    await renew(groups,!long)
    await network.resume()
    phase='reprise'
    const recovery=performance.now()
    await fleet.recover()
    const recoveryMs=Math.round(performance.now()-recovery)
    phase='intégrité'
    const counts=fleet.counts()
    assert.deepEqual(counts,[8,36,141,11,39,144])
    await network.verify()
    await verifyNotes(groups,counts)
    const http=network.report()
    assert(recoveryMs>0)
    assert.equal(http.offline,52)
    assert.equal(http.expired,52)
    assert.equal(http.reversePairs,52)
    // 15 seed chunks, 260 live edits, 104 queued edits, 156 replays.
    assert.equal(http.verified,379)
    assert.equal(http.duplicates,156)
    assert.equal(http.acknowledged,535)
    return {outageMs,recoveryMs,counts,latency:fleet.report(),http}
  }finally{
    try{fleet.close()}finally{await network.close()}
  }
}
try{
  console.log('Notes Axum',JSON.stringify(await run()))
}catch(error){
  const location=error.stack?.match(/(?:notes|note-http|load-[a-z]+|client)\.mjs:\d+/)?.[0]
  console.error('Échec notes Axum',phase,location??'étape inconnue')
  process.exitCode=1
}
