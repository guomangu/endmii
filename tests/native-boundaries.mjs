import {runInNewContext} from 'node:vm'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'

const root=new URL('../',import.meta.url)
const read=file=>readFileSync(new URL(file,root),'utf8')
const files=(dir,ext)=>readdirSync(new URL(dir,root)).filter(f=>f.endsWith(ext)).map(f=>dir+'/'+f)
const java=files('android/src','.java')
const activity=read('android/src/Portable.java').replace(/\s+/g,'')

test('PERM • manifeste, refus WebView et absence de capture audio',()=>{
  assert.doesNotMatch(read('android/AndroidManifest.xml'),/RECORD_AUDIO|FOREGROUND_SERVICE_MICROPHONE/)
  assert.ok(activity.includes('onPermissionRequest(PermissionRequestr){r.deny();}'))
  for(const file of java)
    assert.ok(!/\b(?:AudioRecord|MediaRecorder|RECORD_AUDIO|RESOURCE_AUDIO_CAPTURE)\b/.test(read(file)),file)
  for(const file of files('portable','.js')){
    let source=read(file)
    if(file==='portable/cast-camera.js'){
      const qr="navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'environment'}})"
      assert.ok(source.includes(qr))
      assert.match(source,/!event\.isTrusted/)
      source=source.replace(qr,'')
    }
    assert.ok(!/\b(?:getUserMedia|webkitGetUserMedia|mozGetUserMedia|getDisplayMedia)\b/.test(source),file)
  }
})

test('SEC-04 • les ports Android sont remis au seul document local attendu',()=>{
  assert.ok(activity.includes('StringORIGIN="https://appassets.androidplatform.net";'))
  assert.ok(activity.includes('StringROOT=ORIGIN+"/portable/";'))
  assert.ok(activity.includes('if(closed||!ROOT.equals(url)||!ROOT.equals(w.getUrl()))return;'))
  const start=activity.match(/onPageStarted\([^{]+\)\{([^}]+)\}/)?.[1]
  assert.ok(start?.includes('generation++;'))
  const ports=['directory','background','exports','journal','profiles']
  for(const port of ports) assert.ok(start.includes(port+'.close();'),port)
  assert.ok(activity.includes('finallongticket=generation;'))
  assert.ok(activity.includes('window!==window.top'))
  assert.ok(activity.includes('if(!e.isTrusted||e.source||location.href!=='))
  assert.ok(activity.includes("e.origin&&e.origin!=='null'&&e.origin!==location.origin"))
  const guarded=activity.split('if(closed||ticket!=generation||!ROOT.equals(w.getUrl()))return;')[1]?.split('}')[0]
  const calls=ports.map(port=>port+'.attach(w'+(port==='directory'?'':',ORIGIN')+');')
  assert.deepEqual(activity.match(/\w+\.attach\([^;]+;/g),calls)
  assert.equal(guarded,calls.join(''))
  const directory=read('android/src/BackupDirectory.java').replace(/\s+/g,'')
  for(const guard of [
    'if(port!=null||!Portable.ROOT.equals(view.getUrl()))return;',
    'returnchannel!=null&&port==channel&&page!=null&&Portable.ROOT.equals(page.getUrl());',
    'onMessage(WebMessagePortchannel,WebMessagemessage){if(!active(channel))return;',
    'if(pending==null||code!=request)return;WebMessagePortchannel=pendingPort;',
    'clearPicker();if(active(channel))io.execute(()->run(channel,args,uri));',
    'port=null;page=null;clearPicker();if(old!=null){try{old.close();',
    'if(scope==null||scope!=port)thrownewIOException();',
    'owner.runOnUiThread(()->{if(!active(channel))return;try{channel.postMessage('
  ]) assert.ok(directory.includes(guard),guard)
  assert.equal(directory.match(/\.postMessage\(/g)?.length,1)
  let count=0
  for(const file of java){
    const source=read(file).replace(/\s+/g,'')
    assert.ok(!source.includes('addJavascriptInterface('),file)
    for(const [post] of source.matchAll(/\.postWebMessage\([^;]+;/g)){
      const target=file==='android/src/BackupDirectory.java'?'Portable.ORIGIN':'origin'
      assert.ok(post.endsWith(',Uri.parse('+target+'));'),file)
      count++
    }
  }
  assert.equal(count,calls.length)
})

test('SEC-01 • masquage des valeurs saisies sans cacher les champs ordinaires',async()=>{
  const {captureScreen}=await import('./browser/capture.mjs')
  const revealed=['#password','#local-password','#accessKey','#secretKey','#paste-link-url',
    '[autocomplete=current-password]','[autocomplete=new-password]']
  const field=(selector,value)=>({type:'text',value,matches:query=>query.split(',').includes(selector)})
  const marked=[],removed=[]
  let style='',frames=0,disposed=false
  const browser={
    requestAnimationFrame:callback=>{frames++;callback()},
    getComputedStyle:()=>({opacity:style.includes(marked[0][1])?'0':'1'})
  }
  const evaluate=(fn,...args)=>runInNewContext('('+fn.toString()+')',browser)(...args)
  const locator=id=>({id,evaluateAll:(fn,attr)=>evaluate(fn,[{
    setAttribute:key=>marked.push([id,key]),removeAttribute:key=>removed.push(key)
  }],attr)})
  const fields={
    evaluateAll:(fn,pattern)=>fn([
      field('#username','Exemple'),
      {value:'GUUU_PRIVATE_CANARY_fixture'},
      {placeholder:'GUUU_PRIVATE_CANARY_hint'},
      {type:'password',value:'synthetic'},
      {type:'password',value:''},
      {value:'?X-Amz-Signature=synthetic'},
      ...revealed.map(selector=>field(selector,'synthetic')),
      ...revealed.map(selector=>field(selector,'')),
      field('#search','Ordinaire')
    ],pattern),
    nth:locator
  }
  let mask
  await captureScreen({
    isClosed:()=>false,
    evaluate,
    addStyleTag:({content})=>{
      assert.match(content,/opacity:0!important/)
      style=content
      return {
        evaluate:fn=>fn({remove:()=>{style=''}}),
        dispose:()=>{disposed=true}
      }
    },
    locator:selector=>selector.startsWith('input')?fields:locator('sensitive-elements'),
    getByText:pattern=>locator(pattern.test('GUUU_PRIVATE_CANARY_text')),
    screenshot:options=>{
      assert.equal(frames,2)
      assert.ok(style.includes(marked[0][1]))
      mask=options.mask.map(item=>item.id)
      assert.ok(options.style.includes(marked[0][1]))
    }
  },{mask:[locator('existing')]})
  assert.equal(style,'')
  assert.ok(disposed)
  assert.deepEqual(marked.map(([id])=>id),mask)
  assert.deepEqual(removed,[marked[0][1]])
  assert.deepEqual(mask,['existing',true,'sensitive-elements','sensitive-elements',1,2,3,5,6,7,8,9,10,11,12])
})
