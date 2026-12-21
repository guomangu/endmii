import {execFileSync} from 'node:child_process'
import {launchFixture} from '../portable/tests/launch-fixture.mjs'
import assert from 'node:assert/strict'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {join} from 'node:path'

const [phase,port]=process.argv.slice(2)
assert.match(port,/^\d+$/)
const dir=process.env.TMPDIR, app='https://app.invalid', origin='https://relay.invalid'
const browser=await launchFixture()
try {
  const page=await browser.newPage({serviceWorkers:'block'})
  const traffic=[]
  await page.route('**/*',async route=>{
    const r=route.request(),url=new URL(r.url())
    if(url.origin===app && url.pathname==='/')return route.fulfill({body:'<!doctype html>',contentType:'text/html'})
    if(url.origin===app && /^\/[a-z0-9-]+\.js$/.test(url.pathname))
      return route.fulfill({body:await readFile('portable'+url.pathname),contentType:'text/javascript'})
    assert.equal(url.origin,origin)
    assert.match(url.pathname,/^\/portable\/publications\/v1\/[a-z]+$/)
    assert.equal(r.method(),'POST')
    if(phase==='guest'||phase==='denied')assert.match(url.pathname,/\/(open|object)$/)
    const response=await fetch('http://127.0.0.1:'+port+url.pathname,{method:'POST',redirect:'error',
      headers:{Authorization:r.headers().authorization,Origin:app,'Content-Type':'application/json'},body:r.postDataBuffer()})
    traffic.push(response.status)
    assert.match(response.headers.get('cache-control'),/no-store/)
    await route.fulfill({status:response.status,body:Buffer.from(await response.arrayBuffer()),
      headers:{'access-control-allow-origin':app,'content-type':response.headers.get('content-type')}})
  })
  await page.goto(app)
  await page.evaluate(async()=>{window.api=await import('./publication.js')})
  if(phase==='owner'){
    await page.exposeFunction('store',async(id,oid,b64)=>{
      for(const name of [id,oid])assert.match(name,/^[A-Za-z0-9_-]{22}$/)
      const folder=join(dir,'permanent/v1',id)
      await mkdir(folder,{recursive:true})
      await writeFile(join(folder,oid),Buffer.from(b64,'base64'),{flag:'wx'})
    })
    const video=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=12',
      '-t','3','-an','-c:v','libvpx','-threads','1','-g','6','-cluster_time_limit','500','-f','webm','pipe:1'])
    const record=await page.evaluate(async({origin,token,video})=>{
      const source=Uint8Array.from(atob(video),c=>c.charCodeAt(0))
      const db=await api.publicationStore(new Uint8Array(32),'local-owner')
      const options={origin,token,entries:[{id:'a',path:'été.txt',sourceHash:'1'.repeat(64),size:4194305},
        {id:'d',folder:true,path:'Films',size:0},
        {id:'b',sourceHash:'2'.repeat(64),path:'Films/démo.webm',type:'video/webm',size:source.length}],
        read:(e,a,b)=>e.id==='b'?source.slice(a,b):new Uint8Array(b-a).fill(a?2:1),check:()=>{},save:db.save,
        put:async(id,oid,bytes)=>{
          const data=await new Promise((resolve,reject)=>{
            const reader=new FileReader()
            reader.onload=()=>resolve(reader.result.split(',')[1])
            reader.onerror=reject
            reader.readAsDataURL(new Blob([bytes]))
          })
          await store(id,oid,data)
        }}
      let checkpoint,checked=0
      const encrypted=new Map()
      const put=async(id,oid,bytes)=>{
        await options.put(id,oid,bytes)
        encrypted.set(oid,bytes)
      }
      const matches=async(id,ref)=>{
        checked++
        const bytes=encrypted.get(ref.objectId)
        const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
        return btoa(String.fromCharCode(...hash)).replaceAll('+','-').replaceAll('/','_').slice(0,43)===ref.digest
      }
      try{
        await api.publish({...options,put,matches,save:async r=>{
          await db.save(r)
          if(r.staged){checkpoint=structuredClone(r);throw Error('simulated shutdown')}
        }})
        throw Error('checkpoint not reached')
      }catch(e){if(e.message!=='simulated shutdown')throw e}
      const first=await api.publish({...options,matches,previous:checkpoint,read:(e,a,b)=>{
        if(e.id==='a')throw Error('completed file reread')
        return options.read(e,a,b)
      }})
      if(checked!==3)throw Error('resume digest count')
      const stale=await api.openPublication(first.fragment,origin)
      const next={...options,previous:first,read:()=>{throw Error('Unchanged file reread')}}
      let calls=0
      try{
        await api.publish({...next,check:()=>{if(++calls===2)throw Error('selection changed')}})
        throw Error('Unconfirmed change')
      }catch(error){if(error.message!=='selection changed')throw error}
      if((await api.openPublication(first.fragment,origin)).version!==1)throw Error('premature commit')
      const [saved]=await db.list()
      const second=await api.publish({...next,previous:saved})
      if(second.version!==2 || second.fragment!==first.fragment)throw Error('unstable link')
      try{await stale.read(stale.entries[0],0,1);throw Error('stale read')}
      catch(e){if(e.status!==409 && !e.message.includes('obsolète'))throw e}
      return second
    },{origin,token:process.env.TEST_OWNER,video:video.toString('base64')})
    await writeFile(join(dir,'record'),JSON.stringify(record),{mode:0o600})
    await writeFile(join(dir,'fragment'),record.fragment,{mode:0o600})
  }else if(phase==='revoke'){
    await page.evaluate(r=>api.revokePublication(r),JSON.parse(await readFile(join(dir,'record'),'utf8')))
  }else{
    const fragment=await readFile(join(dir,'fragment'),'utf8')
    const open=()=>page.evaluate(async({fragment,origin})=>{
      const guest=await api.openPublication(fragment,origin)
      const file=guest.entries[0]
      return [file.path,...await guest.read(file,4194303,4194305)]
    },{fragment,origin})
    if(phase==='guest'){
      assert.deepEqual(await open(),['été.txt',1,2])
      page.on('dialog',dialog=>dialog.accept())
      const decoded=await page.evaluate(async fragment=>{
        const {guest}=await import('./pub-ui.js')
        const session=await guest(fragment,'',new AbortController().signal)
        const file=session.entries.find(e=>e.name==='démo.webm')
        const player=document.createElement('video'),media=new MediaSource()
        player.muted=true
        document.body.append(player)
        const once=(el,name)=>new Promise((resolve,reject)=>{
          el.addEventListener(name,()=>resolve(),{once:true})
          el.addEventListener('error',()=>reject(Error(name)),{once:true})
          setTimeout(()=>reject(Error('timeout '+name)),15000)
        })
        const ready=once(media,'sourceopen')
        player.src=URL.createObjectURL(media)
        try{
          await ready
          const buffer=media.addSourceBuffer('video/webm; codecs="vp8"')
          for await(const bytes of session.chunks(file.id)){
            const update=once(buffer,'updateend')
            buffer.appendBuffer(bytes)
            await update
          }
          media.endOfStream()
          await player.play()
          player.pause()
          const seek=once(player,'seeked')
          player.currentTime=1.5
          await seek
          await player.play()
          return player.videoWidth===160 && player.currentTime>=1.5
        }finally{player.pause();URL.revokeObjectURL(player.src);session.lock()}
      },fragment)
      assert.ok(decoded)
    }
    else {
      await assert.rejects(open(),/404/)
      assert.deepEqual(traffic,[404])
    }
  }
  assert(traffic.length)
} finally { await browser.close() }
