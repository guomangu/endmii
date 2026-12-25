// Use two real launcher instances on an ephemeral Windows machine.
// Route only the synthetic S3 endpoint to the existing in-memory fixture.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {readFile,writeFile,unlink} from 'node:fs/promises'
import assert from 'node:assert/strict'

const servers=[]
const test='portable/tests/rc58-edge.mjs'
try{
  const ports=[]
  for(let i=0;i<2;i++){
    const child=spawn(process.argv[2],['--preview'])
    servers.push(child)
    const [url]=await once(createInterface({input:child.stdout}),'line',{signal:AbortSignal.timeout(15000)})
    assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/)
    ports.push(new URL(url).port)
  }
  assert.notEqual(...ports)
  const source=(await readFile('portable/tests/windows-browser.mjs','utf8')).replaceAll('\r\n','\n')
  const start=source.indexOf('      const response=await route.fetch(')
  const end=source.indexOf('    }\n    if(!url.startsWith(origin',start)
  assert.ok(start>0 && end>start)
  const native=(source.slice(0,start)+'      return route.continue()\n'+source.slice(end))
    .replace("if(url.startsWith(site)", `if(url===new URL('/lease.js',site).href && ['GET','HEAD'].includes(req.method())) return route.continue()
    if(url.startsWith(site)`)
    .replace("unexpected.push('requête imprévue')", "unexpected.push([req.method(),new URL(url).origin,new URL(url).pathname])")
    .replace('start(31621)','start('+ports[0]+')')
    .replace('start(31622)','start('+ports[1]+')')
    .replace('chromium.launch({args:',"chromium.launch({channel:'msedge',args:")
    .replace('Windows simulé','Windows Edge natif, S3 simulé')
  await writeFile(test,native,{flag:'wx'})
  try{await import('../../'+test)}finally{await unlink(test)}
}finally{
  for(const child of servers) if(child.exitCode===null) child.kill()
}
