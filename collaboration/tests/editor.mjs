// Isolated editor fixture. The PDF reader is served only as a sandboxed frame.
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {mkdir,copyFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {restartCluster} from './restart.mjs'
import {viewerAssets} from '../../tests/studio/viewer-assets.mjs'
import {profiles} from './profiles.mjs'
const manual=process.argv[3]==='--manual'
const root=process.env.PGHOST
assert.match(root,/^\/tmp\/guuu-pg-[A-Za-z0-9]{9}$/)
const ui=join(root,'ui')
const src=fileURLToPath(new URL('../../portable/team/',import.meta.url))
const {build}=createRequire(new URL('../../tests/studio/package.json',import.meta.url))('esbuild')
const result=await build({absWorkingDir:src,entryPoints:['browser.js'],bundle:true,write:false,
  platform:'browser',target:'chrome130',format:'esm',legalComments:'eof',logLevel:'silent',metafile:true})
assert(result.outputFiles.length===1 && Object.values(result.metafile.outputs).every(out=>!out.imports.length))
await mkdir(ui,{mode:0o700})
await writeFile(join(ui,'browser.js'),result.outputFiles[0].contents,{flag:'wx',mode:0o600})
for(const name of ['browser.html','browser.css'])await copyFile(join(src,name),join(ui,name))
const {code,css}=await viewerAssets(build)
await writeFile(join(ui,'viewer.js'),code,{flag:'wx',mode:0o600})
await writeFile(join(ui,'studio.css'),css,{flag:'wx',mode:0o600})
const profile=await profiles(!manual)
let child,closed,logs
async function start(){
  child=spawn(process.argv[2],[],{stdio:['ignore','pipe','pipe'],env:{...process.env,
  GUUU_TEAM_ASSETS:ui,GUUU_OIDC_ISSUER:profile.issuer,GUUU_OIDC_JWKS:JSON.stringify(profile.jwks)}})
  closed=once(child,'close')
  logs=''
  for(const pipe of [child.stdout,child.stderr])pipe.on('data',chunk=>{logs+=chunk})
  const lines=createInterface({input:child.stdout})
  const [url]=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(10000)}),
    closed.then(()=>{throw Error('Relais arrêté avant écoute')})])
  assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(url))
  profile.bind(url)
  return url
}
async function stop(){
  if(!child)return
  child.kill('SIGTERM')
  const timer=setTimeout(()=>child.kill('SIGKILL'),3000)
  try{await closed}finally{clearTimeout(timer);child=null}
  assert(/^http:\/\/127\.0\.0\.1:\d+\n$/.test(logs),'Sortie inattendue du relais')
}
async function restart(){
  await stop()
  process.env.GUUU_CHECK_ID=randomUUID()
  await writeFile(join(root,'restart-id'),process.env.GUUU_CHECK_ID,{flag:'wx',mode:0o600})
  restartCluster()
  return start()
}
try{
  const url=await start()
  if(manual){
    console.log('Équipe locale',url+'/team-axum','Kits temporaires',profile.keys)
    console.log('Choisissez un kit par profil et le même nom chez le fournisseur fictif. Entrée pour fermer.')
    const prompt=createInterface({input:process.stdin})
    try{await Promise.race([once(prompt,'line'),once(prompt,'close'),closed])}finally{prompt.close()}
  }else{
    const {structured}=await import('./structured-flow.mjs')
    for(const kind of ['rich','project'])await structured(url,join(profile.keys,kind),kind)
    const {pdfFlow}=await import('./pdf-flow.mjs')
    await pdfFlow(url,join(profile.keys,'pdf'))
    const {transferFlow}=await import('./transfer-flow.mjs')
    await transferFlow(url,profile.keys)
    const {exercise}=await import('./editor-flow.mjs')
    const current=await exercise(url,profile.keys,restart)
    const {invitationFlow}=await import('./invitation-flow.mjs')
    await invitationFlow(current,profile.keys)
  }
}finally{
  try{await stop()}finally{await profile.close()}
}
