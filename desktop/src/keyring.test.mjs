import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const root='http://127.0.0.1:41234/portable/'
const source=readFileSync(new URL('./keyring.js',import.meta.url),'utf8')
  .replace('__ROOT__',root).replace('__CAP__','fake')

function frame(href=root,child=false){
  const messages=[]
  const window={webkit:{messageHandlers:{guuuKeyring:{postMessage:value=>messages.push(JSON.parse(value))}}}}
  window.top=child?{}:window
  const location={href}
  runInNewContext(source,{window,location,crypto,setTimeout:()=>{}})
  return {window,location,messages}
}

test('Only the exact main document receives the Linux capability',()=>{
  for(const other of [frame(root,true),frame(root+'#link=demo'),frame(root+'?query'),frame(root.replace('41234','41235'))]){
    assert.equal(other.window.takeGuuuKeyring,undefined)
    assert.equal(other.messages.length,0)
  }
})

test('No implicit request and no delivery after navigation',async()=>{
  const {window,location,messages}=frame()
  const send=window.takeGuuuKeyring()
  assert.equal(window.takeGuuuKeyring,undefined)
  assert.equal(messages.length,0)
  const pending=send('lookup')
  assert.equal(messages.length,1)
  const [{id,cap}]=messages
  assert.equal(cap,'fake')
  window.guuuKeyringReturn('wrong-id','incorrect')
  location.href=root+'#other'
  window.guuuKeyringReturn(id,'incorrect')
  location.href=root
  window.guuuKeyringReturn(id,'accepted')
  assert.equal(await pending,'accepted')
  location.href=root+'?other'
  await assert.rejects(send('clear'))
  assert.equal(messages.length,1)
})

test('Catalogue read and write are serialized with a private snapshot',async()=>{
  const {window,messages}=frame()
  const send=window.takeGuuuKeyring()
  const read=send('readProfiles'), write=send('writeProfiles',[])
  assert.equal(messages.length,1)
  window.guuuKeyringReturn(messages[0].id,[{auto:false}])
  const rows=await read
  rows[0].auto=true
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(messages[1].data,{previous:[{auto:false}],next:[]})
  window.guuuKeyringReturn(messages[1].id,true)
  assert.equal(await write,true)
})
