import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as settle} from 'node:timers/promises'
import {TransferQueue} from '../portable/transfers.js'

// Horloge virtuelle en ms. Un seul lien FIFO à 32 Mio/s, RTT de 50 ms
// hors occupation du lien. Aucun octet utile, réseau ou coffre réel.
const MiB = 2 ** 20
const videoEnd = 120_000
const p95 = values => values.slice().sort((a,b) => a-b)[Math.ceil(values.length * .95)-1]

for (const writes of [false,true]) test('Charge mixte '+(writes?'avec écritures simulées':'sans éditeur'), async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  let now = 0, freeAt = 0, inFlight = 0, peakBytes = 0, stalls = 0
  const samples = {upload:[], download:[], video:[], note:[]}
  function request(kind, bytes, done) {
    const start = now
    freeAt = Math.max(now, freeAt) + bytes / (32 * MiB) * 1000
    inFlight += bytes
    peakBytes = Math.max(peakBytes, inFlight)
    setTimeout(() => {
      inFlight -= bytes
      samples[kind].push(now-start)
      done()
    }, Math.ceil(freeAt-now) + 50)
  }

  // Un segment par seconde, première échéance à 500 ms.
  for (let ms=0; ms<videoEnd; ms+=1000) {
    setTimeout(() => request('video', MiB, () => {
      if (now > ms+500) stalls++
    }), ms)
  }
  if (writes) for (let ms=0; ms<videoEnd; ms+=500) {
    setTimeout(() => request('note', 100*1024, () => {}), ms)
  }

  const open = () => new TransferQueue(() => {}, () => now < videoEnd)
  let queue = open()
  const jobs = []
  function add(kind, count, bytes) {
    const task = {kind,count,bytes,confirmed:0}
    jobs.push(task)
    submit(task)
  }
  function submit(task) {
    const {kind,count,bytes} = task
    task.job = queue.enqueue(kind, async control => {
      while (task.confirmed < count) {
        await control.wait()
        await new Promise(resolve => request(kind, bytes, resolve))
        task.confirmed++
        control.progress(task.confirmed*bytes, count*bytes)
      }
    }, null, {kind: kind==='upload'?'import':'export'})
  }
  async function advance() {
    now += 5
    t.mock.timers.tick(5)
    await settle()
    for (const {job} of jobs) if (job.state==='failed') throw job.error
    assert.ok(now < 300_000, 'File bloquée')
  }

  add('upload', 256, 4*MiB)
  add('download', 256, 4*MiB)
  while (jobs[0].confirmed < 8) await advance()
  const paused = jobs[0].confirmed
  jobs[0].job.toggle()
  add('upload', 1024, MiB)
  const resumeAt = now+1000
  while (now<resumeAt) await advance()
  assert.equal(jobs[0].confirmed, paused)
  assert.equal(jobs[2].job.state,'queued')
  assert.ok(jobs[1].confirmed > paused)

  // Fermeture contrôlée après drainage. Le banc rejoue les curseurs en
  // mémoire, ce qui ne prouve pas une reprise persistante inter-onglets.
  queue.close()
  await settle()
  while (inFlight) await advance()
  assert.ok(jobs.every(({job}) => job.state==='cancelled'))
  queue = open()
  for (const task of jobs) submit(task)
  while (jobs.some(({job}) => job.state!=='complete') || now<videoEnd || inFlight) await advance()
  assert.deepEqual(jobs.map(task => task.confirmed), [256,256,1024])
  const counts = Object.fromEntries(Object.entries(samples).map(([k,v]) => [k,v.length]))
  assert.deepEqual(counts, {upload:1280,download:256,video:120,note:writes?240:0})
  const get = counts.download+counts.video, put = counts.upload+counts.note
  // Coût fictif en unités relatives, GET=1, PUT=10, hors métadonnées et trafic.
  console.log(JSON.stringify({
    simulation:'TransferQueue', writes, elapsedMs:now, get, put, costUnits:get+10*put,
    peakLogicalBytes:peakBytes, nodeHeapUsedBytes:process.memoryUsage().heapUsed,
    p95Ms:Object.fromEntries(Object.entries(samples).filter(([,v]) => v.length).map(([k,v]) => [k,p95(v)])),
    lateSegments:stalls
  }))
  queue.close()
})
