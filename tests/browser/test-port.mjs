// Persistent fixtures need the same TCP origins after a real shutdown. Keep
// an independent pair of exclusive loopback UDP sockets as cooperative locks:
// the OS releases them on process exit (including SIGKILL), with no lock files.
import {createSocket} from 'node:dgram'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:net'

const host='127.0.0.1'
const leases=new Set()
const [low,high]=process.platform==='linux'
  ?readFileSync('/proc/sys/net/ipv4/ip_local_port_range','utf8').trim().split(/\s+/).map(Number)
  :[32768,65535]
if(!Number.isInteger(low) || !Number.isInteger(high) || low>high)
  throw Error('Plage de ports éphémères inconnue.')

export async function testPort(){
  for(let base=21000;base<=65534;base+=2){
    if(base+1>=low && base<=high) continue
    const locks=[],probes=[]
    try{
      for(const port of [base,base+1]){
        const lock=createSocket('udp4')
        locks.push(lock)
        lock.bind({address:host,port,exclusive:true})
        await once(lock,'listening')
        lock.unref()
        const probe=createServer()
        probe.listen({host,port,exclusive:true})
        await once(probe,'listening')
        probes.push(probe)
      }
      for(const lock of locks) leases.add(lock)
      return base
    }catch(error){
      for(const lock of locks) lock.close()
      // Only discovery skips busy candidates. Never retry the actual lab
      // startup: a leaked TCP listener on a previous origin must fail loudly.
      if(error.code!=='EADDRINUSE') throw error
    }finally{
      await Promise.all(probes.map(probe=>new Promise(resolve=>probe.close(resolve))))
    }
  }
  throw Error('Aucune paire de ports de test disponible.')
}
