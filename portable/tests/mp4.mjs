import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {inspectMp4} from '../mp4.js'

function movie(t){
  const dir=mkdtempSync(fileURLToPath(new URL('./fixture-',import.meta.url)))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=dir+'/test.m4a'
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=f=333:d=0.25',
    '-f','lavfi','-i','sine=f=665:d=0.25','-map','0:a','-map','1:a',
    '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=fra','-c:a','aac',file])
  return readFileSync(file)
}

test('MP4 multilingue, lecture par plages identique au Blob sans modifier le coffre',async t=>{
  const original=movie(t), source=Buffer.from(original)
  const entry={id:'fixture',name:'test.m4a',size:source.length}
  let reads=0
  const session={async *chunks(){reads++;yield source}}
  const whole=await inspectMp4(session,entry,new Blob([source]))
  const range=await inspectMp4(session,entry,null)
  assert.equal(reads,1)
  assert.deepEqual(range.audio.map(t=>t.language),['en','fr'])
  assert.deepEqual(range.audio.map(t=>t.enabled),[true,false])
  for(const [index,language] of ['eng','fra'].entries()){
    const output=Buffer.from(await whole.blob(index).arrayBuffer())
    assert.equal(output.length,source.length)
    const split=Buffer.alloc(source.length)
    for(let i=0;i<source.length;i++) split[i]=range.patch(index,source.subarray(i,i+1),i)[0]
    assert.deepEqual(split,output)
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream_tags=language','-of','json','pipe:0'],{input:output}))
    assert.deepEqual(probe.streams.map(s=>s.tags.language),[language])
  }
  assert.deepEqual(source,original)
  assert.throws(()=>range.patch(-1,source,0))
  session.locked=true
  assert.throws(()=>whole.blob(0))
})
test('MP4 tronqué, fragmenté, chiffré, référence externe et analyse interrompue',async t=>{
  const bytes=movie(t)
  const entry={name:'test.mp4',size:bytes.length}
  for(const [from,to] of [['mdat','moof'],['mp4a','enca'],['url ','urn ']]){
    const changed=Buffer.from(bytes)
    changed.write(to,changed.indexOf(from))
    assert.equal(await inspectMp4({},entry,new Blob([changed])),null)
  }
  assert.equal(await inspectMp4({},{...entry,size:bytes.length-1},new Blob([bytes.subarray(1)])),null)
  await assert.rejects(inspectMp4({},entry,new Blob([bytes]),AbortSignal.abort()),{name:'AbortError'})
})
