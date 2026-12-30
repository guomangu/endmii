// Only check.sh provisions the disposable cluster and one-time restart marker.
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {fixture,verifyJournal,holdWrites} from './load-pg.mjs'
import {transport} from './load-http.mjs'
import {clients} from './load-clients.mjs'
import {restartCluster} from './restart.mjs'

async function interrupt(fleet,http){
  await fleet.stage()
  const lock=await holdWrites()
  try{
    const before=http.report().requests
    // Keep the SQL lock until the child has exited. A slow scheduling turn
    // must not move some of the requests to the restarted process.
    const pending=fleet.interrupt()
    pending.catch(()=>{}) // Re-throw below, even if the barrier fails first.
    try{
      await lock.blocked()
      const deadline=performance.now()+1500
      while(http.report().requests<before+20 && performance.now()<deadline)await wait(5)
      assert.equal(http.report().requests,before+20)
    }finally{
      await http.stop(true)
      await pending
    }
  }finally{await lock.release()}
}

async function run(){
  const groups=await fixture()
  assert.deepEqual(groups.map(g=>g.length),[5,5,5,5])
  const http=transport(groups.flat())
  const fleet=clients(groups,http.request)
  try{
    await http.start()
    await http.limits()
    await fleet.seed()
    const start=performance.now()
    for(let wave=0;wave<5;wave++)await fleet.round()
    const elapsed=performance.now()-start
    http.loseAck()
    await fleet.lose()
    await interrupt(fleet,http)
    const recovery=performance.now()
    restartCluster()
    await http.start()
    await fleet.recover()
    const recoveryMs=Math.round(performance.now()-recovery)
    await fleet.verify()
    const counts=fleet.counts()
    await verifyJournal(counts)
    await http.limits()
    const transportStats=http.report()
    assert.equal(transportStats.refusals,6)
    assert.equal(transportStats.lostAcks,1)
    assert.equal(transportStats.interrupted,20)
    return {operations:100,elapsedMs:Math.round(elapsed),
      operationsPerSecond:Number((100000/elapsed).toFixed(2)),recoveryMs,
      counts,latency:fleet.report(),http:transportStats}
  }finally{
    try{fleet.close()}finally{await http.stop()}
  }
}
try{
  console.log('Charge Axum',JSON.stringify(await run()))
}catch(error){
  // Do not print assertion operands, request bodies, tokens or SQL.
  const location=error.stack?.match(/(?:load(?:-[a-z]+)?|restart)\.mjs:\d+/)?.[0]
  console.error('Échec charge Axum',location??'phase inconnue')
  process.exitCode=1
}
