import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as settle} from 'node:timers/promises'
import {TransferQueue} from '../transfers.js'
import {planZip} from '../zip-export.js'
import {download} from '../download.js'

for(const kind of ['import','zip']) test('Pause active indépendante : '+kind,async()=>{
  const queue=new TransferQueue(()=>{})
  const first=queue.enqueue('A',async control=>{
    await Promise.resolve()
    await control.wait()
  },null,{kind})
  first.toggle()
  const second=queue.enqueue('B',()=>{},null,{kind:kind==='zip'?'export':'import'})
  const other=queue.enqueue('C',()=>{},null,{kind:kind==='zip'?'import':'zip'})
  await settle()
  assert.deepEqual([first.state,second.state,other.state],['paused','queued','complete'])
  first.toggle()
  await settle()
  assert.deepEqual([first.state,second.state],['complete','complete'])
})

test('1 000 lots, erreur non acquittée et reconstruction après incident de rendu',async()=>{
  let fail=true,recovered
  const queue=new TransferQueue(()=>{
    if(fail){fail=false;throw new Error('render')}
  },undefined,null,()=>{recovered=queue.jobs})
  const failed=queue.enqueue('failed',()=>{throw new Error('source')})
  for(let i=0;i<1000;i++) queue.enqueue(String(i),()=>{})
  await settle()
  assert.equal(queue.renderErrors,1)
  assert.ok(recovered.includes(failed))
  assert.equal(queue.jobs.length,51)
  assert.equal(queue.jobs[0],failed)
  assert.equal(queue.jobs[1].label,'950')
  assert.equal(queue.jobs.at(-1).state,'complete')
})

test('ZIP inclut en-têtes et dossiers dans les deux limites',()=>{
  const plan=entries=>planZip({view:()=>({entries})},entries)
  const max=128*1024**2
  const file={id:'a',name:'a',size:max-100}
  assert.equal(plan([file])[0].length,max)
  assert.throws(()=>plan([{...file,size:file.size+1}]),{code:'limit'})
  assert.equal(plan([file,{id:'b',name:'b',size:1}]).length,2)
  const entries=Array.from({length:10001},(_,i)=>({id:String(i),name:String(i),folder:true}))
  assert.deepEqual(plan(entries).map(part=>part.count),[10000,1])
})

test('Téléchargement individuel à 256 Mio, puis sans sélecteur au-delà',async t=>{
  const size=256*1024**2
  const session={read:async()=>{throw new DOMException('test','NetworkError')}}
  const file={id:'a',name:'a',size}
  globalThis.window={}
  t.after(()=>{delete globalThis.window})
  await assert.rejects(download(session,file),{code:'network'})
  await assert.rejects(download(session,{...file,size:size+1}),{code:'size'})
  await assert.rejects(download({access:'inbox'},file),{code:'rights'})
  window.showSaveFilePicker=async()=>{throw new DOMException('test','QuotaExceededError')}
  await assert.rejects(download(session,{...file,size:size+1}),{code:'space'})
})
