import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {webcrypto} from 'node:crypto'

const root='http://127.0.0.1:41234/portable/'
const source=readFileSync(new URL('./local_state.js',import.meta.url),'utf8')
  .replace('__ROOT__',root).replaceAll('__CAP__','fake')
function frame(href=root,child=false){
  const messages=[]
  const window={webkit:{messageHandlers:{guuuLocalState:{postMessage:value=>messages.push(JSON.parse(value))}}}}
  window.top=child?{}:window
  const location={href}
  runInNewContext(source,{window,location,crypto:webcrypto,setTimeout,clearTimeout})
  return {window,location,messages}
}
test('État GTK limité à la page exacte, retours liés et sérialisés',async()=>{
  for(const f of [frame(root+'#link=x'),frame('https://example.invalid/'),frame(root,true)]){
    assert.equal(f.window.guuuLocalState,undefined)
  }
  const {window,location,messages}=frame()
  const key='guuu.routes.v3.'+'a'.repeat(64)
  const first=window.guuuLocalState('get',key)
  const second=window.guuuLocalState('remove',key)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(messages.length,1)
  assert.equal(messages[0].cap,'fake')
  window.guuuLocalStateReturn('fake',{value:'bad'})
  window.guuuLocalStateReturn(messages[0].id,{value:null})
  assert.equal(await first,null)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(messages.length,2)
  window.guuuLocalStateReturn(messages[1].id,null)
  await assert.rejects(second)
  location.href='https://example.invalid/'
  await assert.rejects(window.guuuLocalState('get',key))
  assert.equal(messages.length,2)
})
