import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const root='http://127.0.0.1:41234/portable/'
const source=readFileSync(new URL('./journal.js',import.meta.url),'utf8')
  .replace('__ROOT__',root).replace('__CAP__','fake')

function frame(href=root,child=false){
  const messages=[]
  const window={webkit:{messageHandlers:{guuuJournal:{postMessage:value=>messages.push(JSON.parse(value))}}}}
  window.addEventListener=(_,cb)=>window.hide=cb
  window.top=child?{}:window
  const location={href}
  runInNewContext(source,{window,location,crypto,setTimeout:()=>{}})
  return {window,location,messages}
}

test('Only the exact main document receives the Linux capability',()=>{
  for(const other of [frame(root,true),frame(root+'#link=demo'),frame(root+'?query'),frame(root.replace('41234','41235'))]){
    assert.equal(other.window.takeGuuuJournal,undefined)
    assert.equal(other.messages.length,0)
  }
})
test('Single use, document nonce and cancellation on navigation',()=>{
  const {window,messages}=frame()
  const take=window.takeGuuuJournal
  const port=take()
  assert.equal(take(),undefined)
  port.postMessage('{"id":1}')
  const {nonce,data}=messages[0]
  assert.equal(data,'{"id":1}')
  let count=0
  port.onmessage=()=>count++
  window.guuuJournalReturn('invalid','{}')
  assert.equal(count,0)
  window.guuuJournalReturn(nonce,'{}')
  assert.equal(count,1)
  window.hide()
  assert.throws(()=>port.postMessage('{}'))
  window.guuuJournalReturn(nonce,'{}')
  assert.equal(count,1)
})
