// One synthetic client process. Keys arrive through the private test pipe.
import {teamClient} from './client.mjs'
import {openOutbox} from './outbox.mjs'

let input = ''
for await (const chunk of process.stdin) input += chunk
const {user,keyBytes,path,text} = JSON.parse(input)
const key = await crypto.subtle.importKey('raw',Uint8Array.from(keyBytes),'AES-GCM',false,['encrypt','decrypt'])
const outbox = openOutbox(path,user)
const client = teamClient({...user,authors:new Map([[user.device,user.publicKey]]),
  keys:new Map([[1,key]]),outbox,request(){ throw Error('Hors ligne') }})
await client.insert(0,text)
process.stdout.write('committed\n')
setInterval(()=>{},10000)
