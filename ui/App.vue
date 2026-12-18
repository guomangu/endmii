<script setup lang="ts">
import {keepVideoAwake} from '../portable/screen-wake.js'
import {computed,watch,ref,nextTick,onBeforeUnmount,onMounted} from 'vue'
import {attachWindow} from './windows'
import {systemPlayback,canRoute,routeMedia} from '../web/companion/windows.js'
import {useTracks} from './useTracks'
import {trackLabel} from './tracks'
import {remoteParent, visibleRemote} from './tree'
import {invoke,connected,desktop,web,endWeb} from './ipc'
import {SkipBack,SkipForward,ZoomIn,ZoomOut,Maximize,Folder,FolderPlus,File,Clock3,ShieldCheck,HardDrive,Search,Upload,LockKeyhole,RefreshCw,ChevronRight,ArrowDownAZ,ArrowUpZA,X,Play,Pause,Info,FolderOpen,KeyRound,CloudOff,Cloud,CloudUpload,Download} from '@lucide/vue'

import {categories, extracted, format, type Category} from './formats'

const openingDrive=ref(false)
async function openPortable(){
  if(!desktop || openingDrive.value) return
  const feedback=settings.value?.open ? settingsError : error
  feedback.value=''
  openingDrive.value=true
  try { await invoke('open_portable') }
  catch { feedback.value='Impossible d’ouvrir Mon Drive. Vérifiez l’installation de WebKitGTK 4.1 et réessayez.' }
  finally { openingDrive.value=false }
}
const category=ref<Category>()
const group=(entry:Entry)=>format(entry)?.[0]
import BackgroundTransfers from './BackgroundTransfers.vue'
const linuxDesktop=desktop && /Linux/i.test(navigator.platform) && !/Android/i.test(navigator.userAgent)
import Share from './Share.vue'
import CastPanel from './CastPanel.vue'
const castPanel=ref<InstanceType<typeof CastPanel>>()
import MetadataPanel from "./MetadataPanel.vue"
import {matchesMetadata,type Criterion,type Metadata} from "./metadata"
import {Tags,Users,Globe,Settings,Sun,Moon} from '@lucide/vue'
const sharing=ref(false)
function showSharing(){
  if(busy.value) return
  navigate()
  sharing.value=true
}
type Entry = {metadata?:Metadata,id:string,parent:string,name:string,folder:boolean,size:number,modified:number,copied:boolean,destination?:string,pending?:string}
type ImportReport = {entries:Entry[],files:number,folders:number,renamed:number,failed:number,pending:number,cancelled:boolean}
type Destination = {id:string,label:string,temporary:boolean}
const settings=ref<HTMLDialogElement>()
const settingsError=ref('')
const preferences=new Map<string,string>()
function stored(key:string){
  if(web) return preferences.get(key) || ''
  try{return localStorage.getItem(key) || ''}catch{return ''}
}
function save(key:string,value:string){
  if(web){preferences.set(key,value);return}
  try{
    if(value) localStorage.setItem(key,value)
    else localStorage.removeItem(key)
  }catch{settingsError.value='Préférence appliquée uniquement pour cette session.'}
}
const theme=ref(stored('guuu.theme')==='dark'?'dark':'light')
document.documentElement.dataset.theme=theme.value
function chooseTheme(next:'dark'|'light'){
  if(theme.value===next) return
  if(web){
    themeChanged=true
    void invoke('theme_'+next).catch(()=>{settingsError.value='Thème appliqué uniquement pour cette session.'})
  }
  theme.value=next
  document.documentElement.dataset.theme=next
  save('guuu.theme',next)
}
const native = connected
const locked = ref(desktop)
const busy = ref(false)
const error = ref('')
const entries = ref<Entry[]>([])
const parent = ref('')
const recent = ref(false)
const remote = ref(false)
const exportDialog = ref<HTMLDialogElement>()
const exporting = ref<{entry:Entry, remote:boolean}>()
const exportStatus = ref('')
const feedback=ref('')
const exportError = ref('')
const destinations = ref<Destination[]>([])
const importDestination = ref('')
const configReady = ref(false)
const importStatus = ref('')
const importBusy = ref('')
const copyDestination = ref('')
const destinationFilter = ref('')
const destinationLabels = computed(()=>new Map(destinations.value.map(d=>[d.id,d.label])))
const canCopy = computed(()=>!!copyDestination.value && destinationLabels.value.has(copyDestination.value))
const available = (e:Entry)=>!!e.destination && destinationLabels.value.has(e.destination)
const missing = computed(()=>entries.value.some(e=>e.copied && !available(e)))
const unavailable=computed(()=>!!importDestination.value && !destinationLabels.value.has(importDestination.value))
function chooseDestination(id:string){
  if(id && !destinationLabels.value.has(id)) return
  importDestination.value=id
  save('guuu.destination',id)
}
const destinationChoice=computed({
  get:()=>importDestination.value,
  set:chooseDestination
})
async function connection(file:boolean,id?:string){
  if(!native || locked.value || busy.value) return
  if(id && !destinations.value.some(d=>d.id===id && d.temporary)) return
  busy.value=true
  settingsError.value=''
  try{
    if(id){
      closePlayer()
      await playbackQueue
      await invoke('disconnect_s3',{id})
      castPanel.value?.clear()
      forgetCompanion()
      await loadDestinations()
    }else{
      const connected=await invoke<string|null>('connect_s3',{file})
      if(!connected) return
      await loadDestinations()
      if(!destinationLabels.value.has(connected)) throw new Error()
      chooseDestination(connected)
    }
    if(!configReady.value) throw new Error()
  }catch{
    settingsError.value=id?'Déconnexion non confirmée. Actualisez ou verrouillez le coffre.':'Connexion impossible. Vérifiez la configuration et les autorisations S3.'
  }finally{busy.value=false}
}
const canImport = computed(()=>native && !locked.value && configReady.value && !unavailable.value &&
  (!destinations.value.length || destinationLabels.value.has(importDestination.value)))
async function loadDestinations(){
  configReady.value=false
  try{
    destinations.value=await invoke<Destination[]>('s3_destinations')
    if(!importDestination.value) importDestination.value=stored('guuu.destination') || destinations.value[0]?.id || ''
    configReady.value=true
  }catch{
    destinations.value=[]
    error.value='Destinations S3 indisponibles. Vérifiez la configuration puis actualisez.'
  }
  if(configReady.value && ((destinationFilter.value==='missing' && !missing.value) ||
     (destinationFilter.value.startsWith('id:') && !destinationLabels.value.has(destinationFilter.value.slice(3))))){
    parent.value=''
    destinationFilter.value=''
  }
}
const copyDialog = ref<HTMLDialogElement>()
const pending = ref<Entry>()
const query = ref('')
const filters = ['Tous','Dossiers','Fichiers','Vidéos uniquement']
const filter = ref('Tous')
const reverse = ref(false)
const modal = ref<HTMLDialogElement>()
const sharedPlayer=ref(false)
const player = ref<HTMLDialogElement>()
const selected = ref<Entry>()
const name = ref('')
const preview = 'Fonctions natives indisponibles. Ouvrez GUUU sur votre ordinateur.'
const video = (e:Entry) => group(e)==='Vidéos'
const kind = computed(()=>selected.value && group(selected.value))
const icon = (e:Entry)=>categories[group(e) as Category] || File
const folders = computed(()=>entries.value.filter(e=>e.folder && !e.parent))
const byId=computed(()=>new Map(entries.value.map(e=>[e.id,e])))
function browse(id=''){
  if(!remote.value) return navigate(id)
  if(busy.value) return
  parent.value=id
  filter.value='Tous'
  query.value=''
  error.value=exportStatus.value=''
}
const path = computed(()=>{
  const list:Entry[]=[]
  let id=parent.value
  while(id){
    const folder=byId.value.get(id)
    if(!folder || list.includes(folder)) break
    list.unshift(folder)
    id=remote.value ? remoteParent(folder,byId.value) : folder.parent
  }
  return list
})
const metadataEntry=ref<string>()
const metadataTarget=computed(()=>byId.value.get(metadataEntry.value??''))
const metadataKey=ref('')
const metadataValue=ref('')
const criteria=ref<Criterion[]>([])
function addCriterion(){
  const key=metadataKey.value.trim(), value=metadataValue.value.trim()
  if(!key && !value) return
  criteria.value.push({key,value})
  metadataKey.value=metadataValue.value=''
}
function resetMetadata(){
  criteria.value=[]
  metadataKey.value=metadataValue.value=''
}
function updatedMetadata(items:unknown[]){
  entries.value=items as Entry[]
}
const title = computed(()=>category.value?category.value:remote.value?(path.value.at(-1)?.name || 'S3'):recent.value?'Récents':path.value.at(-1)?.name || 'Mon Drive')
const visible = computed(()=>entries.value.filter(e=>
  (category.value ? group(e)===category.value : remote.value ? visibleRemote(e,byId.value,parent.value,query.value) : recent.value ? !e.folder : e.parent===parent.value) &&
  (!remote.value || !destinationFilter.value || (destinationFilter.value==='missing'
    ? !available(e) : destinationFilter.value==='id:'+e.destination)) &&
  (remote.value || e.name.toLowerCase().includes(query.value.trim().toLowerCase())) &&
  matchesMetadata(e.metadata,criteria.value) &&
  (filter.value==='Tous' || (filter.value==='Dossiers' && e.folder) ||
  (filter.value==='Fichiers' && !e.folder) || (filter.value==='Vidéos uniquement' && video(e)))
).sort((a,b)=>recent.value ? b.modified-a.modified : Number(b.folder)-Number(a.folder) ||
  (reverse.value?-1:1)*a.name.localeCompare(b.name,'fr',{numeric:true})))
const bytes=(n:number)=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1}).format(n<1024?n:n<1048576?n/1024:n/1048576)+(n<1024?' o':n<1048576?' Kio':' Mio')
const total=computed(()=>bytes(entries.value.reduce((sum,e)=>sum+(e.folder?0:e.size),0)))
const searching=computed(()=>criteria.value.length || query.value.trim() || filter.value!=='Tous' || (!parent.value && destinationFilter.value))
function navigate(id='',latest=false,s3=false,section?:Category){
  if(busy.value) return
  feedback.value=importStatus.value=''
  sharing.value=false
  category.value=section
  parent.value=id
  destinationFilter.value=''
  remote.value=s3
  recent.value=latest
  query.value=''
  filter.value='Tous'
  error.value=''
  exportStatus.value=''
}
async function importSelection(entry?:Entry){
  if(!native || busy.value || locked.value || remote.value) return
  if(entry ? !entry.pending || !destinationLabels.value.has(entry.pending) : !canImport.value || recent.value) return
  busy.value=true
  error.value=importStatus.value=exportStatus.value=''
  const destination=importDestination.value || null
  importBusy.value=entry?'Nouvel envoi vers S3…':destination?'Sélection, import et envoi vers S3…':'Sélection et import local…'
  try{
    if(entry){
      entries.value=await invoke<Entry[]>('retry_import',{id:entry.id})
      importStatus.value=entries.value.some(e=>e.id===entry.id && e.copied)?'Copie S3 terminée.':'Copie S3 en attente.'
      return
    }
    const report=await invoke<ImportReport>('import_file',{parent:parent.value,destination})
    entries.value=report.entries
    if(report.cancelled){
      importStatus.value='Import annulé.'
      return
    }
    query.value=''
    filter.value='Tous'
    const counts=['Fichiers : '+report.files,'Dossiers : '+report.folders]
    if(report.renamed) counts.push('Renommés : '+report.renamed)
    if(report.failed) counts.push('Échecs : '+report.failed)
    if(report.pending) counts.push('En attente sur S3 : '+report.pending)
    importStatus.value=(report.failed || report.pending?'Import partiel · ':'Import terminé · ')+counts.join(' · ')
  }catch{
    error.value=entry?'Envoi non confirmé. Vérifiez la connexion et actualisez avant de réessayer.':
      'Import interrompu. Actualisez pour vérifier les éléments déjà enregistrés.'
  }finally{
    busy.value=false
    importBusy.value=''
  }
}
const webUrl=ref('')
const webConsent=ref(false)


let themeChanged=false
let webTimer:number|undefined
let webCheck:number|undefined
async function checkWeb(link:string){
  if(!link || webUrl.value!==link) return
  try{
    const active=await invoke<boolean>('web_active')
    if(webUrl.value!==link) return
    if(!active && !busy.value && !document.querySelector('dialog[open]')){
      forgetWeb()
      await run('list')
      return
    }
  }catch{ /* Conserver le bouton d’arrêt si la vérification échoue. */ }
  if(webUrl.value===link) webCheck=window.setTimeout(()=>checkWeb(link),5000)
}
function forgetWeb(){
  clearTimeout(webTimer)
  clearTimeout(webCheck)
  webConsent.value=false
  webUrl.value=''
}
async function toggleWeb(){
  if(!desktop || locked.value || busy.value || (!webUrl.value && !(webConsent.value))) return
  const stop=!!webUrl.value
  busy.value=true
  error.value=''
  try{
    if(stop){
      await invoke('stop_web')
      forgetWeb()
    }else{
      const link=await invoke<string>('start_web')

      const valid=/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/#[a-f0-9]{64}$/.test(link)
      if(!valid || new URL(link).href!==link){
        await invoke('stop_web')
        throw new Error()
      }
      webConsent.value=false
      webUrl.value=link
      webCheck=window.setTimeout(()=>checkWeb(link),5000)
      webTimer=window.setTimeout(()=>{
        if(webUrl.value===link && !busy.value) void toggleWeb()
      },10800000)
    }
  }catch{
    error.value=stop?'Arrêt web non confirmé. Verrouillez le coffre.':'Démarrage web impossible.'
    return
  }finally{busy.value=false}
  if(stop) await run('list')
}
onBeforeUnmount(forgetWeb)
onMounted(()=>{
  if(!web) return
  void run('list')
  void invoke<string>('theme').then(value=>{
    if(!themeChanged && (value==='dark'||value==='light')){
      theme.value=value
      document.documentElement.dataset.theme=value
    }
  }).catch(()=>{})
})
const companionUrl=ref('')
let expiry:number|undefined
let companionCheck:number|undefined
async function checkCompanion(link:string){
  if(!link || companionUrl.value!==link) return
  try{
    const active=await invoke<boolean>('companion_active')
    if(companionUrl.value!==link) return
    if(!active){
      forgetCompanion()
      if(!busy.value && !locked.value && !document.querySelector('dialog[open]')) await run('list')
      return
    }
  }catch{ /* Une erreur de contrôle ne confirme pas la révocation. */ }
  if(companionUrl.value===link) companionCheck=window.setTimeout(()=>checkCompanion(link),5000)
}
function forgetCompanion(){
  window.clearTimeout(companionCheck)
  window.clearTimeout(expiry)
  companionUrl.value=''
}
async function toggleCompanion(){
  if(!native || locked.value || busy.value) return
  busy.value=true
  error.value=''
  const stopping=!!companionUrl.value
  try{
    if(stopping){
      await invoke('stop_companion')
      forgetCompanion()
    }else{
      const link=await invoke<string>('start_companion')
      if(!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/#[a-f0-9]{64}$/.test(link) || new URL(link).href!==link){
        await invoke('stop_companion')
        throw new Error()
      }
      companionUrl.value=link
      companionCheck=window.setTimeout(()=>checkCompanion(link),5000)
      expiry=window.setTimeout(forgetCompanion,600000)
    }
  }catch{
    error.value=stopping?'Arrêt non confirmé. Verrouillez le coffre.':'Démarrage du compagnon impossible.'
  }finally{busy.value=false}
}
onBeforeUnmount(forgetCompanion)
async function run(command:'unlock'|'lock'|'list'|'mkdir'){
  if(!native || busy.value) return
  feedback.value=''
  busy.value=true
  error.value=''
  exportStatus.value=''
  try{
    if(command==='lock'){
      closePlayer()
      await playbackQueue
      await invoke('lock')
      forgetWeb()
      castPanel.value?.clear()
      forgetCompanion()
      settingsError.value=''
      resetMetadata()
      metadataEntry.value=undefined
      entries.value=[]
      destinations.value=[]
      configReady.value=false
      importDestination.value=importStatus.value=''
      copyDestination.value=destinationFilter.value=''
      pending.value=exporting.value=undefined
      parent.value=query.value=name.value=''
      sharing.value=false
      category.value=undefined
      remote.value=false
      recent.value=false
      filter.value='Tous'
      locked.value=true
    }else{
      const payload=command==='mkdir'?{name:name.value.trim(),parent:parent.value}:undefined
      entries.value=await invoke<Entry[]>(command,payload)
      locked.value=false
      if(command==='unlock'||command==='list') await loadDestinations()
      if(command==='list' && configReady.value) feedback.value='Fichiers et destinations actualisés.'
      if(command==='mkdir'){
        feedback.value='Dossier créé.'
        resetMetadata()
        modal.value?.close()
        query.value=''
        filter.value='Tous'
      }
    }
  }catch{
    error.value=command==='unlock'?'Déverrouillage impossible. Vérifiez le trousseau système.':
      command==='mkdir'?'Création impossible. Vérifiez le nom du dossier.':
      command==='lock'?'Verrouillage impossible. Fermez l’application.':'Opération impossible. Vérifiez les accès locaux.'
  }finally{busy.value=false}
}
function confirmExport(entry:Entry){
  if(!native || busy.value || locked.value || entry.folder || (remote.value && (!entry.copied || !available(entry)))) return
  exporting.value={entry,remote:remote.value}
  exportStatus.value=exportError.value=error.value=''
  exportDialog.value?.showModal()
}
async function exportFile(){
  const target=exporting.value
  if(!native || busy.value || locked.value || !target || !exportDialog.value?.open) return
  busy.value=true
  exportError.value=''
  try{
    const saved=await invoke<boolean>('export_file',{id:target.entry.id, remote:target.remote})
    exportStatus.value=saved?'Export terminé':'Export annulé'
    exportDialog.value.close()
  }catch{
    exportError.value=target.remote
      ? 'Export S3 impossible. Vérifiez la connexion, les droits et la destination. La copie locale n’a pas été utilisée.'
      : 'Export impossible. Vérifiez la disponibilité du fichier et choisissez une destination libre et accessible.'
  }finally{busy.value=false}
}
function confirmCopy(entry:Entry){
  if(!native || remote.value || locked.value || busy.value || entry.copied || entry.pending || entry.folder) return
  copyDestination.value=destinations.value.length===1 ? destinations.value[0].id : ''
  pending.value=entry
  error.value=''
  exportStatus.value=''
  copyDialog.value?.showModal()
}
async function copy(){
  if(!native || busy.value || locked.value || remote.value || !pending.value || !canCopy.value || !copyDialog.value?.open) return
  busy.value=true
  error.value=''
  exportStatus.value=''
  try{
    entries.value=await invoke<Entry[]>('copy_s3',{id:pending.value.id,destination:copyDestination.value})
    importStatus.value='Copie S3 terminée.'
    copyDialog.value.close()
  }catch{
    copyDialog.value.close()
    importStatus.value='Copie S3 non confirmée. Cliquez sur Actualiser puis, si la copie est en attente, sur Réessayer.'
  }finally{busy.value=false}
}
function openFolder(){
  name.value=error.value=''
  modal.value?.showModal()
}
const media=ref<HTMLMediaElement>()
const mini=ref(false)
watch(media,(node,_,cleanup)=>{
  if(!node)return
  const stopPlayback=systemPlayback(node,closePlayer)
  const stopWake=keepVideoAwake(node)
  cleanup(()=>{stopWake();stopPlayback()})
},{flush:'sync'})
function compact(){
  const dialog=player.value
  if(!dialog?.open || !media.value)return
  leaveFullscreen()
  dialog.close()
  mini.value=!mini.value
  if(mini.value)dialog.show()
  else dialog.showModal()
  dialog.scrollTop=0
  dialog.querySelector<HTMLButtonElement>('.compact')?.focus({preventScroll:true})
}
async function route(){
  const node=media.value
  if(node && !await routeMedia(node) && node===media.value)mediaError.value='Diffusion indisponible sur cet appareil.'
}
const source=ref('')
const {updateSubtitleWindow,streams,audio,subtitle,alternate,captions,track,audioError,subtitleError,audioBusy,subtitleBusy,
  loaded,audioFailed,subtitleFailed,applyCaptions,chooseAudio,chooseSubtitle,resetTracks}=useTracks(media,selected,{
    audioWindow:(node,id,index,fail)=>attachWindow(node,(start:number)=>invoke<ArrayBuffer>('track_window',{id,index,start,subtitle:false}),fail),
    subtitleWindow:(id,index,start)=>invoke<ArrayBuffer>('track_window',{id,index,start,subtitle:true}),
    audio:(id,index)=>invoke<ArrayBuffer>('audio_track',{id,index}),
    subtitle:(id,index,external)=>invoke<ArrayBuffer>('subtitle_track',{id,index,external})
  })
const externalTracks=computed(()=>entries.value.filter(e=>!e.folder && /\.(vtt|srt)$/i.test(e.name)))
const mediaError=ref('')
const textContent=ref<string>()
const page=ref(0)
const pages=ref(0)
const loadingPage=ref(false)
let generation=0
const playing=ref(false)
const elapsed=ref(0)
const duration=ref(0)
const zoom=ref(100)
const speed=ref(1)
const queue=computed(()=>sharedPlayer.value || !selected.value ? [] :
  visible.value.filter(item=>{
    const type=format(item)?.[1]
    if(!type || (item.copied && !available(item))) return false
    return type.startsWith('audio/') || type.startsWith('video/') ||
      item.size <= (type==='text/plain'?2:16)*1024**2
  }))
const currentIndex=computed(()=>queue.value.findIndex(item=>item.id===selected.value?.id))
function moveTo(index:number){
  const next=queue.value[index]
  if(!next || locked.value || busy.value || sharedPlayer.value || index===currentIndex.value) return
  releaseMedia()
  void open(next)
}
function jump(delta:number){
  const node=media.value
  if(!node || !Number.isFinite(node.duration)) return
  try{node.currentTime=Math.max(0,Math.min(node.duration,node.currentTime+delta))}
  catch{mediaError.value='Impossible de rejoindre cette position.'}
}
function shortcut(event:KeyboardEvent){
  if(event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
     (event.target instanceof Element && event.target.closest('input,select,textarea'))) return
  const key=event.key.toLowerCase()
  if(media.value && ['j','k','l'].includes(key)){
    event.preventDefault()
    if(key==='k'){if(!event.repeat) void toggleAudio()}
    else jump(key==='j'?-10:10)
  }
}
function setSpeed(rate:number){
  const node=media.value
  if(!node) return
  try{
    node.playbackRate=rate
    speed.value=node.playbackRate
  }catch{mediaError.value='Vitesse indisponible sur cet appareil.'}
}
// Keep the same video and text tracks in WebKitGTK's inline compositor.
// Serialize window changes so closing the dialog during entry exits last.
const fullscreenAvailable=linuxDesktop || document.fullscreenEnabled
const windowFullscreen=ref(false)
const fullscreenOptions=ref(false)
let fullscreenQueue=Promise.resolve()
function setWindowFullscreen(enabled:boolean){
  if(windowFullscreen.value===enabled) return
  const ticket=generation
  fullscreenOptions.value=false
  windowFullscreen.value=enabled
  fullscreenQueue=fullscreenQueue.then(async()=>{
    if(enabled && (!active(ticket) || !windowFullscreen.value)) return
    try{await invoke('player_fullscreen',{enabled})}
    catch{
      if(active(ticket) && windowFullscreen.value===enabled){
        windowFullscreen.value=!enabled
        mediaError.value='Plein écran indisponible sur cet appareil.'
      }
    }
  })
}
function leaveFullscreen(){
  if(windowFullscreen.value) setWindowFullscreen(false)
}
function cancelPlayer(){
  if(windowFullscreen.value) leaveFullscreen()
  else closePlayer()
}
function escapeFullscreen(event:KeyboardEvent){
  if(event.key!=='Escape' || !windowFullscreen.value) return
  event.preventDefault()
  event.stopPropagation()
  leaveFullscreen()
}
async function fullscreen(){
  const ticket=generation
  if(linuxDesktop){
    if(media.value && !mini.value && active(ticket)) setWindowFullscreen(!windowFullscreen.value)
    return
  }
  try{await media.value?.requestFullscreen()}
  catch{if(active(ticket)) mediaError.value='Plein écran indisponible sur cet appareil.'}
}
function clock(seconds:number){
  const n=Math.floor(seconds)
  const pad=(v:number)=>String(v).padStart(2,'0')
  const hours=Math.floor(n/3600)
  return (hours ? hours+':' : '')+pad(Math.floor(n/60)%60)+':'+pad(n%60)
}
function syncAudio(event:Event){
  const node=media.value
  if(!node || event.target!==node || !source.value) return
  playing.value=!node.paused && !node.ended
  elapsed.value=Number.isFinite(node.currentTime)?node.currentTime:0
  duration.value=Number.isFinite(node.duration)?node.duration:0
}
async function toggleAudio(){
  const node=media.value
  if(!node) return
  const ticket=generation
  if(!node.paused && !node.ended){
    node.pause()
    return
  }
  const failure='La lecture n’a pas pu démarrer. Vérifiez le format et la sortie audio.'
  if(mediaError.value===failure) mediaError.value=''
  try{
    await node.play()
  }catch(reason){
    if(reason instanceof DOMException && reason.name==='AbortError') return
    if(active(ticket) && node===media.value && node.paused && !mediaError.value)
      mediaError.value=failure
  }
}
function seekAudio(event:Event){
  const node=media.value
  if(!node || !duration.value) return
  try{
    node.currentTime=(event.target as HTMLInputElement).valueAsNumber
    elapsed.value=node.currentTime
    mediaError.value=''
  }catch{
    mediaError.value='Impossible de rejoindre cette position.'
  }
}

// Tauri exposes one playback session. A pending close must precede the next open.
let playbackQueue=Promise.resolve()
let bridgeRequested=false
function detachMedia(){
  leaveFullscreen()
  resetTracks()
  generation++
  playing.value=false
  elapsed.value=duration.value=0
  if(media.value){
    media.value.pause()
    media.value.removeAttribute('src')
    media.value.load()
  }
  if(source.value.startsWith('blob:')) URL.revokeObjectURL(source.value)
  source.value=''
  if(bridgeRequested){
    bridgeRequested=false
    playbackQueue=playbackQueue.then(()=>invoke<void>('close_video')).catch(()=>{
      error.value='Fermeture du lecteur impossible. Verrouillez votre espace.'
    })
  }
}
function releaseMedia(){
  mini.value=false
  zoom.value=100
  speed.value=1
  detachMedia()
  textContent.value=undefined
  page.value=pages.value=0
  loadingPage.value=false
  sharedPlayer.value=false
  selected.value=undefined
  mediaError.value=''
}
function closePlayer(){
  releaseMedia()
  player.value?.close()
}
onBeforeUnmount(releaseMedia)

const active=(ticket:number)=>ticket===generation && player.value?.open && !locked.value

async function showPage(number:number){
  const entry=selected.value
  if(!entry || loadingPage.value || number<1 || (pages.value && number>pages.value)) return
  const ticket=generation
  loadingPage.value=true
  mediaError.value=''
  try{
    const data=sharedPlayer.value
      ? await invoke<ArrayBuffer>('preview_shared',{id:entry.id,name:entry.name,page:number})
      : await invoke<ArrayBuffer>('pdf_page',{id:entry.id,remote:entry.copied,page:number})
    if(!active(ticket)) return
    const count=new DataView(data).getUint32(0,true)
    if(count<number || data.byteLength<=4) throw new Error()
    const url=URL.createObjectURL(new Blob([new Uint8Array(data,4)],{type:'image/png'}))
    if(source.value) URL.revokeObjectURL(source.value)
    source.value=url
    page.value=number
    pages.value=count
  }catch{
    if(active(ticket)) mediaError.value='Impossible de charger cette page PDF.'
  }finally{
    if(active(ticket)) loadingPage.value=false
  }
}

function openShared(id:string,file:{name:string,size:number}){
  if(!sharing.value || locked.value || busy.value || (selected.value && !mini.value)) return
  return open({id,name:file.name,size:file.size,folder:false,copied:true,parent:'',modified:0},true)
}
async function open(e:Entry,shared=false){
  if(e.folder) return browse(e.id)
  if(mini.value) closePlayer()
  sharedPlayer.value=shared
  const request=shared?{id:e.id,name:e.name}:{id:e.id,remote:e.copied}
  const ticket=++generation
  selected.value=e
  error.value=''
  exportStatus.value=''
  await nextTick()
  if(ticket!==generation || locked.value) return
  if(!player.value?.open) player.value?.showModal()
  if(!shared && e.copied && !available(e)){
    mediaError.value='Destination S3 indisponible. Rétablissez sa configuration puis actualisez.'
    return
  }
  const type=format(e)?.[1]
  if(shared && (!type || type===extracted)){
    mediaError.value='Ce format ne dispose pas d’un aperçu partagé.'
    return
  }
  if(!type){
    mediaError.value='Aperçu indisponible pour ce format. Exportez le fichier pour l’ouvrir ailleurs.'
    return
  }
  const stream=kind.value==='Musique'||kind.value==='Vidéos'
  if(shared && stream && e.size>50*1024**3){
    mediaError.value='La lecture partagée est limitée à 50 Gio.'
    return
  }
  const limit=type==='text/plain'?2:16
  if(!stream && e.size>limit*1024*1024){
    mediaError.value='Cet aperçu est limité à '+limit+' Mio.'+(shared?'':' Exportez le fichier pour le consulter.')
    return
  }
  if(type==='application/pdf') return showPage(1)
  try{
    if(!stream || (!shared && e.size<=8*1024*1024)){
      const bytes=shared
        ? await invoke<ArrayBuffer>('preview_shared',{...request,page:0})
        : await invoke<ArrayBuffer>('preview_video',request)
      if(!active(ticket)) return
      if(type==='text/plain' || type===extracted){
        try{
          textContent.value=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
        }catch{
          mediaError.value='Le texte doit être encodé en UTF-8.'
        }
        return
      }
      source.value=URL.createObjectURL(new Blob([bytes],{type}))
    }else{
      bridgeRequested=true
      playbackQueue=playbackQueue.then(async()=>{
        if(ticket!==generation) return
        const url=await invoke<string>(shared?'open_shared':'open_video',request)
        if(ticket!==generation || !player.value?.open || locked.value) return
        if(web){
          if(!/^\/media\/[a-f0-9]{64}$/.test(url)) throw new Error()
          source.value=url
          return
        }
        if(!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/[A-Za-z0-9_./-]+$/.test(url)) throw new Error()
        const parsed=new URL(url)
        if(!parsed.port || parsed.href!==url || parsed.pathname==='/') throw new Error()
        source.value=url
      }).catch(()=>{
        if(ticket===generation){
          detachMedia()
          mediaError.value='Impossible de charger ce fichier.'
        }
      })
      await playbackQueue
    }
  }catch{
    if(ticket===generation) mediaError.value='Impossible de charger ce fichier.'
  }
}
function playbackFailed(event:Event){
  if(event.target===media.value && source.value){
    if(audioFailed()) return
    if(!sharedPlayer.value && selected.value && /\.mkv$/i.test(selected.value.name)
      && selected.value.size<=256*1024**2 && streams.value.some(t=>t.type==='audio')){
      mediaError.value='Lecture MKV native indisponible. Choisissez une piste audio pour essayer la version MP4 avec vidéo H.264.'
      return
    }
    detachMedia()
    mediaError.value='Lecture indisponible pour ce fichier ou ce codec.'
  }
}
</script>

<template>
<main v-if="desktop && locked" class="welcome">
  <header>
    <div class="brand"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 11 16 4l13 7-13 7zM3 17l13 7 13-7M3 23l13 7 13-7"/></svg> GUUU</div>
    <button id="settings-open" aria-label="Réglages" title="Réglages" :disabled="busy" @click="settings?.showModal()"><Settings/></button>
  </header>
  <section :aria-busy="busy">
    <Cloud class="welcome-icon"/>
    <h1>Ouvrir mon Drive</h1>
    <p>Connectez votre stockage S3 dans une fenêtre GUUU dédiée pour retrouver vos fichiers chiffrés sur tous vos appareils.</p>
    <button class="primary" :disabled="busy || openingDrive" @click="openPortable"><FolderOpen/>Se connecter à S3</button>
    <p v-if="openingDrive" role="status">Ouverture de Mon Drive…</p>
    <BackgroundTransfers v-if="linuxDesktop" :disabled="busy"/>
    <div class="local-access">
      <strong>Coffre de cet ordinateur</strong>
      <p>Votre ancien coffre reste accessible avec le trousseau local.</p>
      <button class="outline" :disabled="busy" @click="run('unlock')"><KeyRound/>Déverrouiller</button>
    </div>
    <p v-if="busy" role="status">Ouverture en cours…</p>
    <p v-if="error" role="alert">{{error}}</p>
  </section>
</main>
<template v-else>
<aside>
  <div class="brand"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 11 16 4l13 7-13 7zM3 17l13 7 13-7M3 23l13 7 13-7"/></svg> GUUU</div>
  <nav aria-label="Bibliothèque">
    <button :disabled="busy || locked" :class="{active:!sharing&&!category&&!remote&&!recent&&!parent}" @click="navigate()"><FolderOpen/>Mon Drive</button>
    <button :disabled="busy || locked" :class="{active:recent}" @click="navigate('',true)"><Clock3/>Récents</button>
    <button :disabled="busy || locked" :class="{active:remote}" :aria-pressed="remote" @click="navigate('',false,true)"><Cloud/>S3</button>
    <button :disabled="busy || locked" :class="{active:sharing}" :aria-pressed="sharing" @click="showSharing"><Users/>Partage</button>
    <h2>Bibliothèque</h2>
    <button :disabled="busy || locked" v-for="(symbol,label) in categories" :key="label" :class="{active:category===label}" :aria-pressed="category===label" @click="navigate('',false,false,label)"><component :is="symbol"/>{{ label }}</button>
  </nav>
  <h2>Espaces</h2>
  <button :disabled="busy || locked" class="space" @click="navigate()"><HardDrive/>Cet ordinateur<LockKeyhole v-if="locked"/></button>
  <div class="tree">
    <button :disabled="busy || locked" v-for="e in folders" :key="e.id" :class="{active:!remote&&parent===e.id}" @click="navigate(e.id)"><Folder/><span>{{ e.name }}</span></button>
  </div>
  <footer>
    <div><ShieldCheck/> {{ locked?'Espace verrouillé':native?'Chiffrement local':'Aperçu web' }}</div>
    <small>{{ locked?'Accès protégé':native?total+' de fichiers':'Stockage indisponible' }}</small>
  </footer>
</aside>
<main>
<header>
  <span v-if="sharing" class="share-heading"><Users/>Espaces partagés</span>
  <label v-else class="search"><Search/><input type="search" aria-label="Rechercher" placeholder="Rechercher dans ce dossier ou cette vue" v-model="query" :disabled="locked || busy"></label>
  <CastPanel v-if="!locked" ref="castPanel" :entries="entries" :blocked="busy"/>
  <button id="settings-open" title="Réglages" aria-label="Réglages" :disabled="busy" @click="settings?.showModal()"><Settings/></button>
  <button title="Actualiser" aria-label="Actualiser" :disabled="!native||locked||busy" @click="run('list')"><RefreshCw/></button>
  <button v-if="web" id="web-end" class="outline" @click="endWeb">Quitter</button>
  <button v-else-if="!locked" class="outline" :disabled="!native||busy" @click="run('lock')"><LockKeyhole/>Verrouiller</button>
</header>
<div v-if="desktop && !locked" class="companion">
  <template v-if="webUrl">
    <label for="web-url">Accès local · 3 h maximum</label>
    <input id="web-url" readonly autocomplete="off" spellcheck="false" :value="webUrl" @click="($event.target as HTMLInputElement).select()">
    <button id="web-stop" class="outline" :disabled="busy" @click="toggleWeb()">Arrêter le web</button>
    <details><summary>Copier vers un coffre portable</summary>
      <p>Ouvrez ce lien privé sur cet ordinateur, connectez le compte de destination puis choisissez la migration Linux. Les originaux seront conservés.</p>
      <input id="migration-url" readonly autocomplete="off" spellcheck="false" :value="webUrl.replace('/#','/portable/#')" @click="($event.target as HTMLInputElement).select()">
    </details>
    <small>Collez ce lien privé dans un navigateur fiable sur cet ordinateur. Ne le partagez pas.</small>
  </template>
  <template v-else>
    <label class="web-consent"><input id="web-consent" type="checkbox" v-model="webConsent" :disabled="busy">J’autorise un accès total au coffre, y compris les exports en clair, depuis ce navigateur pendant 3 h maximum.</label>
    <button id="web-start" class="soft" :disabled="busy || !webConsent" @click="toggleWeb()"><Globe/>Activer le web</button>
  </template>
</div>






<div v-if="desktop && !locked" class="companion">
  <template v-if="companionUrl">
    <label for="companion-url">Lien privé · 10 min maximum</label>
    <input id="companion-url" readonly autocomplete="off" spellcheck="false" :value="companionUrl" @click="($event.target as HTMLInputElement).select()">
    <button id="companion-stop" class="outline" :disabled="busy" @click="toggleCompanion">Arrêter</button>
    <small>Collez ce lien dans un navigateur fiable sur cet ordinateur. Ne le partagez pas.</small>
  </template>
  <template v-else>
    <small>Lecture web sur cet ordinateur pendant 10 minutes</small>
    <button id="companion-start" class="soft" :disabled="busy" @click="toggleCompanion"><Globe/>Activer le compagnon</button>
  </template>
</div>
<div v-if="feedback && !busy && !error" class="feedback" role="status">{{feedback}}</div>
<section v-if="sharing && !locked">
  <div v-if="error" role="alert">{{ error }}</div>
  <Share v-if="native" :entries="entries" @media="openShared" :destinations="destinations" :blocked="busy" @busy="busy=$event"/>
  <div v-else class="empty"><Users/><h1>Partage</h1><p>Aperçu web · {{ preview }}</p></div>
</section>
<section v-else :aria-busy="busy">
  <div v-if="!native" class="notice"><CloudOff/>Aperçu web · {{ preview }}</div>
  <div v-if="exportStatus" class="notice" role="status"><Download/>{{ exportStatus }}</div>
  <div v-if="error && !copyDialog?.open && !modal?.open && !player?.open" role="alert">{{ error }}</div>
  <div v-if="!category" class="breadcrumbs"><button :disabled="busy || locked" @click="browse()">{{remote?'Racine S3':'Cet ordinateur'}}</button>
    <template v-for="e in path.slice(0,-1)" :key="e.id"><ChevronRight/><button :disabled="busy || locked" @click="browse(e.id)">{{ e.name }}</button></template>
  </div>
  <div class="heading"><h1>{{ title }}</h1>
    <select v-if="remote && native && !locked" id="destination-filter" v-model="destinationFilter" @change="parent=''" aria-label="Filtrer par destination" :disabled="busy">
      <option value="">Toutes les destinations</option>
      <option v-for="d in destinations" :key="d.id" :value="'id:'+d.id">{{ d.label }}</option>
      <option v-if="missing" value="missing">Destinations indisponibles</option>
    </select>
    <template v-if="!recent && !remote && !category">
      <button class="outline" :disabled="locked||busy" @click="openFolder"><FolderPlus/>Nouveau dossier</button>
      <button v-if="locked||!native" class="primary" disabled><Upload/>Importer</button>
    </template>
  </div>
  <div v-if="native && !locked && !recent && !remote && !category" class="import-bar">
    <template v-if="configReady && destinations.length">
      <label for="import-destination"><CloudUpload/>Envoi S3 immédiat</label>
      <select id="import-destination" v-model="destinationChoice" :disabled="busy || (destinations.length===1 && !unavailable)">
        <option v-if="configReady && unavailable" :value="importDestination" disabled>Destination indisponible</option>
        <option v-for="d in destinations" :key="d.id" :value="d.id">{{ d.label }}</option>
      </select>
    </template>
    <span v-else id="import-mode">{{ unavailable?'Destination indisponible':configReady?'Import local uniquement':'Configuration S3 indisponible' }}</span>
    <button class="primary" :disabled="busy || !canImport" aria-describedby="import-help" @click="importSelection()"><Upload/>Importer</button>
    <small id="import-help">{{ !configReady?'Vérifiez la configuration puis actualisez.':unavailable?'Rétablissez la destination ou choisissez un autre mode dans Réglages.':destinations.length?'Chaque fichier sélectionné, y compris dans les sous-dossiers, sera chiffré et envoyé sans autre confirmation.':'Sélectionnez des fichiers et des dossiers. Les sous-dossiers seront inclus.' }}</small>
  </div>
  <div v-if="importStatus" class="import-summary" role="status">{{ importStatus }}<button aria-label="Masquer le bilan" @click="importStatus=''"><X/></button></div>
  <p v-if="remote && query.trim()" class="remote-scope">Recherche dans tous les dossiers S3 de la sélection</p>
  <div class="filters">
    <small v-if="category">{{ visible.length }} élément{{ visible.length>1?'s':'' }} · Tous les dossiers</small>
    <button v-for="f in category ? [] : filters.filter(f=>!recent||f!=='Dossiers')" :key="f" :aria-pressed="filter===f" :disabled="locked||busy" @click="filter=f">{{ f }}</button>
    <button v-if="!recent" class="sort" :disabled="locked || busy" :aria-pressed="reverse" @click="reverse=!reverse" :title="reverse?'Décroissant':'Croissant'"><ArrowUpZA v-if="reverse"/><ArrowDownAZ v-else/>Nom</button>
  </div>
  <details v-if="!locked" class="metadata-filters">
    <summary>Filtrer les métadonnées <span v-if="criteria.length">({{criteria.length}})</span></summary>
    <form class="meta-form" @submit.prevent="addCriterion">
      <label>Clé ou groupe<input id="metadata-key" v-model="metadataKey" placeholder="Ex. codec_name" autocomplete="off"></label>
      <label>Valeur<input id="metadata-value" v-model="metadataValue" placeholder="Ex. opus" autocomplete="off"></label>
      <button id="metadata-add" class="soft" :disabled="!metadataKey.trim()&&!metadataValue.trim()">Ajouter</button>
      <button id="metadata-reset" type="button" class="outline" @click="resetMetadata">Réinitialiser</button>
    </form>
    <div class="meta-chips">
      <button v-for="(c,i) in criteria" :key="i" class="soft" @click="criteria.splice(i,1)">{{c.key||'Toute clé'}} · {{c.value||'Toute valeur'}} <X/></button>
    </div>
  </details>
  <div v-if="busy" class="empty" role="status"><RefreshCw/>{{ importBusy || 'Opération en cours…' }}</div>
  <div v-else-if="!visible.length" class="empty">
    <div class="art"><Search v-if="searching"/><component v-else-if="category" :is="categories[category]"/><Cloud v-else-if="remote"/><FolderPlus v-else/></div>
    <h3>{{ searching?'Aucun résultat':category?'Cette catégorie est vide':remote && parent?'Ce dossier est vide':remote?'Aucune copie S3':recent?'Aucun fichier récent':parent?'Ce dossier est vide':'Votre espace est vide' }}</h3>
    <p>{{ searching?'Essayez un autre nom ou retirez les filtres.':category?'Les fichiers de cette catégorie dans tous vos dossiers apparaîtront ici.':remote && parent?'Aucune copie dans ce dossier S3.':remote?'Depuis Mon Drive, importez vers une destination S3 ou copiez un fichier local existant.':recent?'Les fichiers importés apparaîtront ici.':native?'Créez un dossier ou importez un fichier depuis cet ordinateur.':'Dans l’application de bureau, créez un dossier ou importez vos premiers fichiers.' }}</p>
    <button v-if="searching" class="outline" @click="resetMetadata();navigate(parent,recent,remote,category)">Effacer les filtres</button>
    <button v-else-if="remote && parent" class="outline" @click="browse(path.at(-2)?.id)">Remonter d’un niveau</button>
    <button v-else-if="category||recent||remote" class="outline" @click="navigate()">Voir mes fichiers</button>
    <button v-else class="soft" @click="openFolder"><FolderPlus/>Créer un dossier</button>
  </div>
  <div v-else class="list">
    <div class="row" v-for="e in visible" :key="e.id">
    <button :disabled="remote && !e.folder && !available(e)" @click="open(e)">
      <Folder v-if="e.folder"/><component v-else :is="icon(e)"/>
      <span>{{ e.name }}<em v-if="format(e)?.[1]===''">Sans aperçu</em></span><small>{{ new Date(e.modified*1000).toLocaleDateString('fr-FR') }}</small>
      <small class="entry-size">{{ e.folder?'Dossier':bytes(e.size) }}</small><Play v-if="format(e)?.[1] && (video(e)||group(e)==='Musique')"/><ChevronRight v-else-if="e.folder"/><Info v-else/>
    </button>
    <small v-if="remote" class="destination" :class="{missing:!available(e)}">{{ destinationLabels.get(e.destination ?? '') || 'Destination indisponible' }}</small>
    <template v-if="!remote">
      <small v-if="e.copied" class="copied"><Cloud/>Copié sur S3</small>
      <div v-else-if="e.pending" class="waiting">
        <small>En attente · {{ destinationLabels.get(e.pending) || 'Destination indisponible' }}</small>
        <button class="soft" aria-label="Réessayer" :disabled="busy || !destinationLabels.has(e.pending)" @click="importSelection(e)"><RefreshCw/>Réessayer</button>
      </div>
      <button v-else-if="native && !e.folder" class="soft copy" aria-label="Copier vers S3" @click="confirmCopy(e)"><CloudUpload/>Copier vers S3</button>
    </template>
    <button v-if="native && !e.folder" class="metadata-open" aria-label="Métadonnées" title="Métadonnées" @click="metadataEntry=e.id"><Tags/></button>
    <button v-if="native && !e.folder" class="outline export" :disabled="remote && !available(e)" aria-label="Exporter" @click="confirmExport(e)"><Download/>Exporter</button>
    </div>
  </div>
</section>
</main>
</template>
<MetadataPanel v-if="native && !locked && metadataTarget" :entry="metadataTarget" :probe="group(metadataTarget)==='Vidéos'||group(metadataTarget)==='Musique'" @close="metadataEntry=undefined" @updated="updatedMetadata"/>
<dialog ref="settings" class="settings" aria-labelledby="settings-title" @cancel="busy && $event.preventDefault()">
  <div class="heading"><h3 id="settings-title">Réglages</h3><button aria-label="Fermer" :disabled="busy" @click="settings?.close()"><X/></button></div>
  <strong>Apparence</strong>
  <div class="themes">
    <button id="theme-light" :aria-pressed="theme==='light'" @click="chooseTheme('light')"><Sun/>Clair</button>
    <button id="theme-dark" :aria-pressed="theme==='dark'" @click="chooseTheme('dark')"><Moon/>Sombre</button>
  </div>
  <strong>Connexions S3</strong>
    <button v-if="desktop" class="soft" :disabled="openingDrive" @click="openPortable"><FolderOpen/>Se connecter à S3</button>
    <a v-else-if="web" href="/portable/" target="_blank" rel="noopener noreferrer">Se connecter à S3 dans un nouvel onglet</a>
  <p v-if="!native">Les connexions sont disponibles dans l’application de bureau.</p>
  <p v-else-if="locked">Déverrouillez le coffre pour gérer vos connexions.</p>
  <template v-else>
    <p>Les connexions temporaires disparaissent au verrouillage. Une nouvelle connexion devient la destination des prochains imports.</p>
    <div class="connection-actions">
      <button id="s3-connect" class="primary" :disabled="busy" @click="connection(false)">Connecter S3</button>
      <button id="s3-file" class="outline" :disabled="busy" @click="connection(true)">Depuis un fichier</button>
    </div>
    <label for="settings-destination">Destination des imports</label>
    <select id="settings-destination" v-model="destinationChoice" :disabled="busy || !configReady">
      <option v-if="configReady && unavailable" :value="importDestination" disabled>Destination indisponible</option>
      <option v-if="!configReady" :value="importDestination">Configuration indisponible</option>
      <option v-else-if="!destinations.length" value="">Import local uniquement</option>
      <option v-for="d in destinations" :key="d.id" :value="d.id">{{d.label}}</option>
    </select>
    <p v-if="unavailable">Imports suspendus. Reconnectez la destination mémorisée ou choisissez explicitement une autre option.</p>
    <div v-for="d in destinations" :key="d.id" class="connection">
      <span>{{d.label}}<small>{{d.temporary?'Temporaire':'Configurée au démarrage'}}</small></span>
      <button v-if="d.temporary" class="outline s3-disconnect" :disabled="busy" @click="connection(false,d.id)">Déconnecter</button>
    </div>
    <p v-if="destinations.some(d=>d.temporary)">La déconnexion ferme aussi le compagnon et interrompt la lecture et la diffusion.</p>
  </template>
  <div v-if="settingsError" role="alert">{{settingsError}}</div>
</dialog>
<dialog ref="exportDialog" aria-labelledby="export-title" aria-describedby="export-warning" @cancel="busy && $event.preventDefault()" @close="exporting=undefined;exportError=''">
  <form @submit.prevent="exportFile">
    <h3 id="export-title">Exporter en clair</h3>
    <strong v-if="exporting">{{ exporting.entry.name }} · {{ bytes(exporting.entry.size) }}</strong>
    <p id="export-warning">La copie issue de {{ exporting?.remote ? 'S3' : 'cet ordinateur' }} sera enregistrée en clair, sans la protection du coffre. Choisissez un emplacement sûr. Aucun fichier existant ne sera écrasé.</p>
    <p v-if="busy" role="status">Export en cours…</p>
    <div v-if="exportError" role="alert">{{ exportError }}</div>
    <div class="actions">
      <button type="button" class="outline" autofocus :disabled="busy" @click="exportDialog?.close()">Annuler</button>
      <button class="primary" :disabled="busy || !native || !exporting">Choisir la destination</button>
    </div>
  </form>
</dialog>
<dialog ref="copyDialog" aria-labelledby="copy-title" @cancel="busy && $event.preventDefault()" @close="pending=undefined;copyDestination='';error=''">
  <form @submit.prevent="copy">
    <h3 id="copy-title">Copier vers S3</h3>
    <strong v-if="pending">{{ pending.name }} · {{ bytes(pending.size) }}</strong>
    <label for="copy-destination">Destination S3
      <select id="copy-destination" v-model="copyDestination" required :disabled="busy || !destinations.length">
        <option value="" disabled>Choisir une destination</option>
        <option v-for="d in destinations" :key="d.id" :value="d.id">{{ d.label }}</option>
      </select>
    </label>
    <p v-if="!destinations.length" role="alert">Aucune destination disponible. Vérifiez la configuration S3 puis actualisez.</p>
    <p v-else>Une copie chiffrée sera envoyée à la destination sélectionnée. Le fichier local sera conservé. Le transfert et le stockage peuvent être facturés.</p>
    <p v-if="busy" role="status">Envoi en cours…</p>
    <div v-if="error" role="alert">{{ error }}</div>
    <div class="actions">
      <button type="button" class="outline" autofocus :disabled="busy" @click="copyDialog?.close()">Annuler</button>
      <button class="primary" :disabled="busy || !native || !pending || !canCopy">Confirmer la copie</button>
    </div>
  </form>
</dialog>
<dialog ref="modal" aria-labelledby="create-title" @cancel="busy && $event.preventDefault()" @close="error='';name=''">
  <form @submit.prevent="native && name.trim() && run('mkdir')">
    <h3 id="create-title">Nouveau dossier</h3>
    <label>Nom du dossier<input v-model="name" autofocus required maxlength="255" :disabled="busy" placeholder="Ex. Voyages"></label>
    <p v-if="!native">{{ preview }}</p>
    <div v-if="error" role="alert">{{ error }}</div>
    <div class="actions"><button type="button" class="outline" :disabled="busy" @click="modal?.close()">Annuler</button>
      <button class="primary" :disabled="!native||busy||!name.trim()">Créer</button></div>
  </form>
</dialog>
<dialog :id="sharedPlayer?'share-player':undefined" ref="player" class="viewer" :class="{mini,'window-fullscreen':windowFullscreen,'linux-player':linuxDesktop,'show-options':fullscreenOptions}" @keydown.capture="escapeFullscreen" @keydown="shortcut" aria-labelledby="detail-title" @cancel.prevent="cancelPlayer" @close="!player?.open && releaseMedia()">
  <template v-if="selected">
    <div class="heading"><h3 id="detail-title">{{ selected.name }}</h3>
      <button v-if="media" class="compact" :aria-label="mini?'Restaurer le lecteur':'Réduire le lecteur'" @click="compact">{{mini?'↗':'↘'}}</button>
      <button :id="sharedPlayer?'share-close':undefined" aria-label="Fermer" autofocus @click="closePlayer"><X/></button></div>
    <div class="source-label"><Cloud v-if="selected.copied"/><HardDrive v-else/>{{ selected.copied ? 'S3' : 'Local' }}</div>
    <div v-if="currentIndex>=0 && queue.length>1" class="transport">
      <button aria-label="Fichier précédent" :disabled="currentIndex===0" @click="moveTo(currentIndex-1)"><SkipBack/></button>
      <select aria-label="File de lecture" :value="currentIndex" @change="moveTo(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="(item,index) in queue" :key="item.id" :value="index">{{index+1}} · {{item.name}}</option>
      </select>
      <button aria-label="Fichier suivant" :disabled="currentIndex===queue.length-1" @click="moveTo(currentIndex+1)"><SkipForward/></button>
    </div>
    <div v-if="textContent!==undefined || pages || (source && kind==='Images')" class="transport">
      <button aria-label="Zoom arrière" :disabled="zoom<=50" @click="zoom-=25"><ZoomOut/></button>
      <span role="status">{{zoom}} %</span>
      <button aria-label="Zoom avant" :disabled="zoom>=300" @click="zoom+=25"><ZoomIn/></button>
      <button @click="zoom=100">Ajuster</button>
    </div>
    <p v-if="textContent!==undefined && format(selected)?.[1]===extracted">Texte extrait · Sans mise en forme</p>
    <pre v-if="textContent!==undefined" :style="{fontSize:16*zoom/100+'px'}">{{ textContent || 'Document vide' }}</pre>
    <div v-else-if="pages" class="pdf-page">
      <div class="canvas" :key="page"><img :style="{width:zoom+'%',height:zoom+'%',maxHeight:'none'}" :src="source" :alt="'Page '+page" @error="mediaError='Aperçu PDF illisible.'"/></div>
      <div class="pagination">
        <button class="outline" :disabled="loadingPage || page===1" @click="showPage(page-1)">Précédente</button>
        <span role="status">{{ loadingPage?'Chargement…':page+' / '+pages }}</span>
        <button class="outline" :disabled="loadingPage || page===pages" @click="showPage(page+1)">Suivante</button>
      </div>
    </div>
    <div v-else-if="source && kind==='Images'" class="canvas"><img :style="{width:zoom+'%',height:zoom+'%',maxHeight:'none'}" :src="source" :alt="selected.name" @error="mediaError='Image illisible ou format non pris en charge.'"/></div>
    <div v-else-if="source && kind==='Musique'" class="track">
      <div class="record"><component :is="categories.Musique"/></div>
      <audio ref="media" preload="metadata" :src="alternate || source" :aria-label="selected.name"
        @loadedmetadata="syncAudio($event);setSpeed(speed);loaded()" @durationchange="syncAudio" @timeupdate="syncAudio"
        @play="syncAudio" @pause="syncAudio" @ended="syncAudio" @seeked="syncAudio"
        @error="playbackFailed"></audio>
      <div class="audio-controls">
        <button type="button" class="primary" :aria-label="playing?'Pause':'Lecture'" @click="toggleAudio">
          <Pause v-if="playing"/><Play v-else/>{{ playing?'Pause':'Lecture' }}
        </button>
        <div class="audio-progress">
          <input type="range" min="0" :max="duration || 1" step="0.1" :value="elapsed"
            :disabled="!duration" aria-label="Position de lecture"
            :aria-valuetext="clock(elapsed)+' sur '+clock(duration)" @input="seekAudio">
          <div class="audio-times">
            <span class="audio-current">Position {{ clock(elapsed) }}</span>
            <span class="audio-duration">Durée {{ duration ? clock(duration) : '–:––' }}</span>
          </div>
        </div>
      </div>
    </div>
    <div v-else-if="source" class="video-stage">
    <video ref="media" controls playsinline :controlslist="linuxDesktop?'nofullscreen':undefined" :src="alternate || source" :aria-label="selected.name" @loadedmetadata="mediaError='';setSpeed(speed);loaded()" @ratechange="speed=media?.playbackRate||1" @timeupdate="updateSubtitleWindow" @seeked="updateSubtitleWindow" @error="playbackFailed">
      <track v-if="captions" :key="captions" ref="track" kind="subtitles" srclang="und" label="Sous-titres GUUU" :src="captions" default @load="applyCaptions" @error="subtitleFailed">
    </video>
    <div v-if="linuxDesktop && !mini" class="video-actions">
      <button :aria-label="windowFullscreen?'Quitter le plein écran':'Plein écran'" :aria-pressed="windowFullscreen" @click="fullscreen"><Maximize/></button>
      <button v-if="windowFullscreen" :aria-pressed="fullscreenOptions" @click="fullscreenOptions=!fullscreenOptions">Options</button>
    </div>
    </div>
    <p v-else-if="!mediaError" role="status">Chargement…</p>
    <div v-if="source && (kind==='Musique'||kind==='Vidéos')" class="transport">
      <select aria-label="Vitesse de lecture" :value="speed" @change="setSpeed(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="rate in [0.5,0.75,1,1.25,1.5,1.75,2]" :key="rate" :value="rate">{{rate}}×</option>
      </select>
      <button v-if="canRoute(media)" @click="route">Diffuser</button>
      <button v-if="kind==='Vidéos' && fullscreenAvailable && !linuxDesktop" aria-label="Plein écran" @click="fullscreen"><Maximize/></button>
      <small>J / K / L · Reculer, lecture ou pause, avancer</small>
    </div>
    <template v-if="!sharedPlayer && source && (kind==='Musique'||kind==='Vidéos')">
      <div class="track-options">
        <label>Audio
          <select id="audio-track" :value="audio" @change="chooseAudio(($event.target as HTMLSelectElement).value)">
            <option value="original">Source originale</option>
            <option v-for="s in streams.filter(t=>t.type==='audio')" :key="s.index" :value="String(s.index)">{{trackLabel(s)}}</option>
          </select>
        </label>
        <label v-if="kind==='Vidéos'">Sous-titres
          <select id="subtitle-track" :value="subtitle" @change="chooseSubtitle(($event.target as HTMLSelectElement).value)">
            <option value="off">Désactivés</option>
            <option v-for="s in streams.filter(t=>t.type==='subtitle')" :key="s.index" :value="String(s.index)">{{trackLabel(s)}}</option>
            <optgroup v-if="externalTracks.length" label="Fichiers du coffre">
              <option v-for="s in externalTracks" :key="s.id" :value="'external:'+s.id">{{byId.get(s.parent)?.name || 'Mon Drive'}} / {{s.name}}</option>
            </optgroup>
          </select>
        </label>
      </div>
      <p v-if="audioBusy||subtitleBusy" role="status">Préparation des pistes…</p>
      <p v-if="audioError" role="alert">{{audioError}}</p>
      <p v-if="subtitleError" role="alert">{{subtitleError}}</p>
    </template>
    <div v-if="mediaError" role="alert">{{ mediaError }}</div>
    <p>{{ bytes(selected.size) }}<template v-if="!sharedPlayer"> · {{ new Date(selected.modified*1000).toLocaleString('fr-FR') }}</template></p>
  </template>
</dialog>
</template>
