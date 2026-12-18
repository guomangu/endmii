import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createWindowsProfiles} from '../portable/windows-profiles.js'
const {profile}=JSON.parse(readFileSync(new URL('../tests/rc17-compat.json',import.meta.url)))
const token='a'.repeat(64)
globalThis.window={top:globalThis}
window.top=window
globalThis.history={replaceState(_,__,path){location.href=new URL(path,location)}}
function launch(port) {
  globalThis.location=new URL('http://127.0.0.1:'+port+'/portable/#guuu-session='+token)
  const client=createWindowsProfiles()
  assert.equal(location.hash,'')
  assert.equal(client.persistent,true)
  return client
}
let revision=0,rows=''
const version=()=>revision.toString(16).padStart(64,'0')
globalThis.fetch=async (url,{headers,body,redirect})=>{
  assert.equal(url,'/profiles')
  assert.equal(headers['X-GUUU-Session'],token)
  assert.equal(redirect,'error')
  if(body!=='read'){
    if(!body.startsWith('write:'+version()+'\n')) return new Response(null,{status:409})
    rows=body.slice(71)
    revision++
  }
  const text=version()+'\n'+rows
  return new Response(text,{headers:{'Content-Length':String(text.length)}})
}
const first=launch(7777)
await first.importProfile(profile)
const second=launch(7778)
const [row]=await second.bridge('readProfiles')
assert.equal(second.exportProfile(row),profile)
assert.equal(row.auto,false)
assert.throws(()=>second.bridge('writeProfiles',[{...row,auto:true}]))
await second.bridge('writeProfiles',[])
await assert.rejects(first.bridge('writeProfiles',[row]))
assert.deepEqual(await first.bridge('readProfiles'),[])
assert.equal(createWindowsProfiles().persistent,false)
