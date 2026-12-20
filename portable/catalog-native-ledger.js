import {sha256} from './crypto.js'
import {base64ToBytes,bytesToBase64} from './local-index.js'

// GTK's ephemeral WebView loses IndexedDB on close. Share only anonymous
// rate counters across profiles, never the encrypted editorial projections.
const key='guuu.rate.v1'
export function nativeLedger(empty,bridge=globalThis.guuuLocalState){
  return async change=>{
    for(let i=0;i<8;i++){
      const before=await bridge('get',key) || ''
      let state=empty()
      if(before){
        const bytes=base64ToBytes(before)
        if(bytes[0]!==1) throw Error('Version de registre inconnue.')
        state=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(1)))
      }
      const result=change(state)
      if(!result.write) return result
      const value=bytesToBase64(new TextEncoder().encode('\x01'+JSON.stringify(state)))
      try{
        await bridge('set',key,value,await sha256(before))
        return result
      }catch(error){
        if((await bridge('get',key)||'')===before) throw error
      }
    }
    throw Error('Registre occupé.')
  }
}
