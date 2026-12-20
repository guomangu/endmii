// Run explicitly with --expose-gc. Measures the streaming engine, excludes UI and storage.
import {analyzeSteps} from '../catalog-engine.js'
import {performance} from 'node:perf_hooks'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

function corpus(){
  const labels=[
    ['film','La.Rive.1973.720p.mp4','La Rive',1973],
    ['film','La.Rive.2008.1080p.mkv','La Rive',2008],
    ['film','12.Lunes.(2012).avi','12 Lunes',2012],
    ['film','Grand vent.mkv','Grand vent',null],
    ['series','Atlas.S04E11.mp4','Atlas',4,11],
    ['series','Hiver.1x12.mkv','Hiver',1,12],
    ['series','Atlas.S04E12.mkv','Atlas',4,12],
    ['series','Hiver.E13.mkv','Hiver',1,13],
    ['music','Lilas - Port - 03 - Minuit.mp3','Minuit','Port',3],
    ['music','Lilas - Port - 04 - Aube.flac','Aube','Port',4],
    ['music','Mira - Port - 04 - Midi.mp3','Midi','Port',4],
    ['music','08.mp3','Orage','Ciel',8]
  ]
  const stats={},groups=new Map()
  for(const page of analyzeSteps(labels.map(([,name],id)=>({id:String(id),name,parent:''})))){
    for(const row of page.rows){
      const [type,,title,a,b]=labels[row.id]
      const s=stats[type]??={total:0,identified:0,correct:0,badMerge:0}
      s.total++
      if(row.review) continue
      s.identified++
      const identity=type==='music'?row.name.split(' - ')[0]+a:type==='film'?title+a:title
      if(groups.has(row.group)&&groups.get(row.group)!==identity) s.badMerge++
      groups.set(row.group,identity)
      if(row.type===type&&row.title===title&&(type==='film'?row.year===a:type==='series'?row.season===a&&row.episodes?.[0]===b:row.album===a&&row.track===b)) s.correct++
    }
  }
  console.log(JSON.stringify(stats))
}
function run(n,shape,total){
  const entries=[]
  let parent=''
  if(shape==='deep') for(let i=0;i<Math.min(n/10,10000);i++){
    entries.push({id:'d'+i,parent,folder:true,name:'Boîte'})
    parent='d'+i
  }
  const names=['Aube.S02E02.mkv','Nuit.2003.mp4','A - B - 02 - C.mp3','0001.mkv']
  for(let i=0;i<n;i++) entries.push({id:String(i),parent,name:shape==='mixed'?names[i%4]:'Aube.S02E02.mkv',size:total/n})
  let cold
  for(const mode of ['cold','warm','1%']){
    if(mode==='1%') for(let i=1;i<=n/100;i++) entries.at(-i).name='Neige.1996.mkv'
    global.gc()
    const base=process.memoryUsage().heapUsed
    const digest=createHash('sha256')
    let first,peak=base,bytes=0,rows=0
    const start=performance.now()
    for(const page of analyzeSteps(entries,null,500)){
      if(!first&&page.rows.some(r=>!r.review)) first=performance.now()-start
      const chunk=JSON.stringify(page.rows)
      rows+=page.rows.length
      bytes+=Buffer.byteLength(chunk)
      digest.update(chunk)
      peak=Math.max(peak,process.memoryUsage().heapUsed)
    }
    const hash=digest.digest('hex')
    if(mode==='cold') cold=hash
    if(mode==='warm') assert.equal(hash,cold)
    assert.equal(rows,n)
    console.log([n,shape,total,mode,first===undefined?'':Math.round(first),Math.round(performance.now()-start),Math.ceil((peak-base)/1048576),bytes].join(','))
  }
}
if(global.gc && process.argv.includes('--measure')){
  corpus()
  console.log('files,shape,bytes,pass,first_ms,total_ms,heap_delta_MiB,json_bytes')
  for(const n of [1000,10000,100000,500000]) for(const shape of ['flat','deep','mixed']) for(const total of [1e11,1e14]) run(n,shape,total)
}
