// Isolated editor fixture. The PDF reader is served only as a sandboxed frame.
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {mkdir,copyFile,writeFile,rm,mkdtemp,cp} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {restartCluster} from './restart.mjs'
import {viewerAssets} from '../../tests/studio/viewer-assets.mjs'
import {profiles} from './profiles.mjs'
const recovery=['--drive-restore','--drive-restore-test'].includes(process.argv[3])
const drive=recovery || ['--drive','--drive-test'].includes(process.argv[3])
const manual=['--manual','--drive'].includes(process.argv[3])
let provision=drive?randomBytes(32).toString('hex'):null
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
const profile=await profiles(!manual,drive)
let child,closed,logs,relay,lab
async function start(host=root,storage){
  const assets=join(host,'ui')
  if(host!==root)await cp(ui,assets,{recursive:true,errorOnExist:true,force:false})
  child=spawn(process.argv[2],[],{stdio:['ignore','pipe','pipe'],env:{...process.env,
  ...(drive?{GUUU_DRIVE_PROVISION:provision}:{}),
  PGHOST:host,PGDATA:host+'/data',...storage?.env,
  GUUU_TEAM_ASSETS:assets,GUUU_OIDC_ISSUER:profile.issuer,GUUU_OIDC_JWKS:JSON.stringify(profile.jwks)}})
  closed=once(child,'close')
  logs=''
  for(const pipe of [child.stdout,child.stderr])pipe.on('data',chunk=>{logs+=chunk})
  const lines=createInterface({input:child.stdout})
  const [url]=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(10000)}),
    closed.then(()=>{throw Error('Relais arrêté avant écoute')})])
  assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(url))
  relay=url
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
async function openLab(keys){
  const {station}=await import('./drive-station.mjs')
  const {startDriveLab}=await import('../../tests/browser/drive-lab.mjs')
  return startDriveLab(await station(keys,provision,()=>relay))
}
async function promptClose(){
  const prompt=createInterface({input:process.stdin})
  try{await Promise.race([once(prompt,'line'),once(prompt,'close'),closed])}finally{prompt.close()}
}
async function restoreDrive(){
  const {moveDrive}=await import('./recovery-drive.mjs')
  const {sealPrivate,openPrivate}=await import('./recovery-private.mjs')
  const {exerciseDrive}=await import('./recovery-browser.mjs')
  const {objects}=await import('./objects.mjs')
  const privateValues=['%PDF-','FICHIER_LIE_731','FICHIER_LIE_732','PRIVATE KEY']
  const confidential=data=>{for(const value of privateValues)assert(!data.includes(value))}
  const source=await objects(privateValues,confidential)
  const work=await mkdtemp('/tmp/guuu-station-')
  try{
    const files=work+'/originals',dir=work+'/server',keys=work+'/new-kits',copies=work+'/copies'
    const archive=work+'/station.guuu',key=work+'/station.key'
    await mkdir(files,{mode:0o700})
    await mkdir(dir,{mode:0o700})
    await start(root,source)
    lab=await openLab(profile.keys)
    const previous=await exerciseDrive(lab.url,relay,profile.keys,files)
    await lab.close()
    lab=null
    await stop()
    const before=performance.now()
    async function restoreStation(digest){
      await sealPrivate(profile.keys,files,archive,key,digest)
      await rm(profile.keys,{recursive:true})
      await rm(files,{recursive:true})
      await openPrivate(keys,copies,archive,key,digest)
    }
    async function checkRestored(target,storage){
      provision=randomBytes(32).toString('hex')
      try{
        await start(target,storage)
        lab=await openLab(keys)
        await exerciseDrive(lab.url,relay,keys,copies,previous)
        previous.revoked.fill(0)
        console.log('Drive restauré · deux documents, rotation, retrait, projet, agenda et fichiers vérifiés en '+Math.round(performance.now()-before)+' ms')
        if(process.argv[3]==='--drive-restore'){
          console.log('Drive fictif restauré',lab.url+'/drive-lab.html','Carte drive-v1.json et kits',keys)
          console.log('Originaux privés',copies,'· utilisez Alice ou admin. Entrée pour fermer et tout effacer.')
          await promptClose()
        }
      }finally{
        await lab?.close()
        lab=null
        await stop()
      }
    }
    await moveDrive(root,source,dir,restoreStation,checkRestored,{privateValues,confidential})
  }finally{
    await source.close()
    await rm(work,{recursive:true})
  }
}
try{
  if(recovery)await restoreDrive()
  else await exercise()
}finally{
  try{await lab?.close()}finally{try{await stop()}finally{await profile.close()}}
}
await rm(ui,{recursive:true})

async function exercise(){
  const url=await start()
  if(drive)lab=await openLab(profile.keys)
  if(manual){
    if(drive)console.log('Drive fictif',lab.url+'/drive-lab.html','Ouvrir Équipe avec drive-v1.json ou drive-v2.json.')

    console.log('Équipe locale',url+'/team-axum','Kits temporaires',profile.keys)
    console.log('Choisissez un kit par profil et le même nom chez le fournisseur fictif. Entrée pour fermer.')
    await promptClose()
  }else if(drive){
    const {driveFlow}=await import('./drive-flow.mjs')
    await driveFlow(lab.url,url,profile.keys,restart)
    const {recovery}=await import("./drive-recovery.mjs")
    await recovery(profile.keys,provision,()=>relay)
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
}
