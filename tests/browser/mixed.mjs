import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,open,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright'
import {mixedServer} from './mixed-store.mjs'
import {editors} from './mixed-editors.mjs'

const full=process.argv[2]==='--full'
const teamOnly=full && process.argv[3]==='--team-only'
assert.ok(process.argv.length===(teamOnly?4:full?3:2),'node tests/browser/mixed.mjs [--full [--team-only]]')
const MiB=2**20, big=full?1024:16, small=full?1024:8
const root=await mkdtemp(join(tmpdir(),'drive-mixed-'))
const video=join(root,'test.webm'), files=[]

async function sources(){
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24',
    '-t','20','-c:v','libvpx','-threads','2','-deadline','realtime','-b:v','600k','-g','24','-an','-cluster_time_limit','1000','-pix_fmt','yuv420p',video])
  // Sparse files are read in full by Chromium. Every MiB has its own marker.
  for(let i=0;i<=small;i++){
    const path=join(root,i?'item-'+String(i-1).padStart(4,'0')+'.bin':'big.bin')
    const file=await open(path,'wx',0o600)
    try{
      const size=i?1:big
      await file.truncate(size*MiB)
      for(let j=0;j<size;j++) await file.write(Buffer.from('synthetic-'+i+'-'+j),0,undefined,j*MiB)
      files.push(path)
    }finally{await file.close()}
  }
}

async function memory(browser){
  const cdp=await browser.newBrowserCDPSession()
  let peakKiB=0,samples=0,busy
  async function sample(){
    const {processInfo}=await cdp.send('SystemInfo.getProcessInfo')
    const rss=await Promise.all(processInfo.map(async ({id})=>{
      try{
        const status=await readFile('/proc/'+id+'/status','utf8')
        return Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]||0)
      }catch(e){if(e.code==='ENOENT'||e.code==='ESRCH')return 0;throw e}
    }))
    peakKiB=Math.max(peakKiB,rss.reduce((a,b)=>a+b,0))
    samples++
  }
  await sample()
  let error
  const timer=setInterval(()=>{
    if(!busy)busy=sample().catch(e=>{error=e}).finally(()=>{busy=null})
  },500)
  return async()=>{
    clearInterval(timer)
    await busy
    if(error)throw error
    if(process.platform==='linux')assert.ok(peakKiB>0)
    return {peakRSSMiB:peakKiB?Math.ceil(peakKiB/1024):null,samples}
  }
}

async function run(team){
  const service=await mixedServer()
  let browser,stopMemory,coedit
  try{
    browser=await chromium.launch()
    const context=await browser.newContext()
    const errors=[]
    async function tab(create){
      const p=await context.newPage()
      p.on('pageerror',e=>errors.push(e.message))
      await p.goto(service.url+'/mixed.html')
      await p.waitForFunction(()=>!!globalThis.mix)
      await p.evaluate(flag=>mix.init(flag),create)
      await p.setInputFiles('#files',files)
      return p
    }
    const a=await tab(true)
    await a.evaluate(()=>{
      const input=document.createElement('input')
      input.id='seed-video'
      input.type='file'
      document.body.append(input)
    })
    await a.setInputFiles('#seed-video',video)
    await a.evaluate(async()=> (await import('/mixed-media.js')).seed(mix.session,document.querySelector('#seed-video').files[0]))
    const b=await tab(false)
    if(team)coedit=await editors(browser,root)
    service.reset()
    stopMemory=await memory(browser)
    const t=performance.now()
    await b.evaluate(async()=> (await import('/mixed-media.js')).start(mix.session))
    await a.evaluate(()=>mix.start())
    await a.evaluate(()=>mix.pauseAndAdd())
    const pause=await a.evaluate(()=>mix.status())
    assert.ok(pause.paused&&pause.bytes>0&&!pause.done&&!pause.error,JSON.stringify(pause))
    const interruption=performance.now()
    await a.close()
    await b.evaluate(()=>mix.resume())
    await b.waitForFunction(n=>mix.status().error||mix.status().done||mix.status().bytes>n,pause.bytes,{timeout:90000})
    const resumeMs=Math.round(performance.now()-interruption)
    await b.waitForFunction(()=>mix.status().done||mix.status().error,null,{timeout:full?1200000:90000})
    const result=await b.evaluate(()=>mix.status())
    assert.ok(result.done&&!result.error,JSON.stringify(result))
    const elapsedMs=Math.round(performance.now()-t)
    const storage=service.stats()
    const rss=await stopMemory()
    stopMemory=null
    const media=await b.evaluate(async()=> (await import('/mixed-media.js')).stop())
    assert.ok(media.frames>0&&media.integrity&&media.downloads>0,JSON.stringify(media))
    const edits=await coedit?.stop()
    const verified=await b.evaluate(()=>mix.verify())
    assert.equal(verified.files,small+1)
    assert.equal(verified.bytes,(big+small)*MiB)
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({chromium:browser.version(),team,full,elapsedMs,MiBs:+((big+small)*1000/elapsedMs).toFixed(2),
      resumeMs,pausedBytes:pause.bytes,...rss,storage,media,edits,verified}))
  }finally{
    try{await stopMemory?.();await coedit?.close()}finally{
      try{await browser?.close()}finally{await service.close()}
    }
  }
}

try{
  await sources()
  for(const team of teamOnly?[true]:[false,true])await run(team)
}finally{await rm(root,{recursive:true,force:true})}
