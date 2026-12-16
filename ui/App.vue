<script setup lang="ts">
import {computed,ref,nextTick,onBeforeUnmount} from 'vue'
import {invoke,isTauri} from '@tauri-apps/api/core'
import {Folder,FolderPlus,File,FileVideo,Clock3,ShieldCheck,HardDrive,Search,Upload,LockKeyhole,RefreshCw,ChevronRight,ArrowDownAZ,ArrowUpZA,X,Play,Info,Layers,FolderOpen,KeyRound,CloudOff,Cloud,CloudUpload,Download} from '@lucide/vue'

type Entry = {id:string,parent:string,name:string,folder:boolean,size:number,modified:number,copied:boolean}
const native = isTauri()
const locked = ref(native)
const busy = ref(false)
const error = ref('')
const entries = ref<Entry[]>([])
const parent = ref('')
const recent = ref(false)
const remote = ref(false)
const exportDialog = ref<HTMLDialogElement>()
const exporting = ref<{entry:Entry, remote:boolean}>()
const exportStatus = ref('')
const exportError = ref('')
const copyDialog = ref<HTMLDialogElement>()
const pending = ref<Entry>()
const query = ref('')
const filters = ['Tous','Dossiers','Fichiers','Vidéos']
const filter = ref('Tous')
const reverse = ref(false)
const modal = ref<HTMLDialogElement>()
const player = ref<HTMLDialogElement>()
const selected = ref<Entry>()
const name = ref('')
const preview = 'Fonctions natives indisponibles. Ouvrez GUUU sur votre ordinateur.'
const video = (e:Entry) => !e.folder && /\.(mp4|webm|ogv|m4v)$/i.test(e.name)
const folders = computed(()=>entries.value.filter(e=>e.folder && !e.parent))
const path = computed(()=>{
  const list:Entry[]=[]
  let id=parent.value
  while(id){
    const folder=entries.value.find(e=>e.id===id)
    if(!folder || list.includes(folder)) break
    list.unshift(folder)
    id=folder.parent
  }
  return list
})
const title = computed(()=>remote.value?'S3':recent.value?'Récents':path.value.at(-1)?.name || 'Mes fichiers')
const visible = computed(()=>entries.value.filter(e=>
  (remote.value ? e.copied && !e.folder : recent.value ? !e.folder : e.parent===parent.value) &&
  e.name.toLowerCase().includes(query.value.trim().toLowerCase()) &&
  (filter.value==='Tous' || (filter.value==='Dossiers' && e.folder) ||
  (filter.value==='Fichiers' && !e.folder) || (filter.value==='Vidéos' && video(e)))
).sort((a,b)=>recent.value ? b.modified-a.modified : Number(b.folder)-Number(a.folder) ||
  (reverse.value?-1:1)*a.name.localeCompare(b.name,'fr',{numeric:true})))
const bytes=(n:number)=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1}).format(n<1024?n:n<1048576?n/1024:n/1048576)+(n<1024?' o':n<1048576?' Kio':' Mio')
const total=computed(()=>bytes(entries.value.reduce((sum,e)=>sum+(e.folder?0:e.size),0)))
const searching=computed(()=>query.value.trim() || filter.value!=='Tous')
function navigate(id='',latest=false,s3=false){
  if(busy.value) return
  parent.value=id
  remote.value=s3
  recent.value=latest
  query.value=''
  filter.value='Tous'
  error.value=''
  exportStatus.value=''
}
async function run(command:'unlock'|'lock'|'list'|'mkdir'|'import_file'){
  if(!native || busy.value) return
  busy.value=true
  error.value=''
  exportStatus.value=''
  try{
    if(command==='lock'){
      closePlayer()
      await playbackQueue
      await invoke('lock')
      entries.value=[]
      parent.value=query.value=name.value=''
      remote.value=false
      recent.value=false
      filter.value='Tous'
      locked.value=true
    }else{
      const payload=command==='mkdir'?{name:name.value.trim(),parent:parent.value}:
        command==='import_file'?{parent:parent.value}:undefined
      entries.value=await invoke<Entry[]>(command,payload)
      locked.value=false
      if(command==='mkdir') modal.value?.close()
      if(command==='mkdir'||command==='import_file'){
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
  if(!native || busy.value || locked.value || entry.folder || (remote.value && !entry.copied)) return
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
  if(!native || remote.value || locked.value || busy.value || entry.copied || entry.folder) return
  pending.value=entry
  error.value=''
  exportStatus.value=''
  copyDialog.value?.showModal()
}
async function copy(){
  if(!native || busy.value || locked.value || remote.value || !pending.value || !copyDialog.value?.open) return
  busy.value=true
  error.value=''
  exportStatus.value=''
  try{
    entries.value=await invoke<Entry[]>('copy_s3',{id:pending.value.id})
    copyDialog.value.close()
  }catch{
    error.value='Copie S3 non confirmée. Vérifiez la connexion et les autorisations.'
  }finally{busy.value=false}
}
function openFolder(){
  name.value=error.value=''
  modal.value?.showModal()
}
const media=ref<HTMLVideoElement>()
const source=ref('')
const mediaError=ref('')
let generation=0

// Tauri exposes one playback session. A pending close must precede the next open.
let playbackQueue=Promise.resolve()
let bridgeRequested=false
function detachMedia(){
  generation++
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
      error.value='Fermeture de la vidéo impossible. Verrouillez votre espace.'
    })
  }
}
function releaseMedia(){
  detachMedia()
  selected.value=undefined
  mediaError.value=''
}
function closePlayer(){
  releaseMedia()
  player.value?.close()
}
onBeforeUnmount(releaseMedia)

async function open(e:Entry){
  if(e.folder) return navigate(e.id)
  const request={id:e.id,remote:remote.value}
  const ticket=++generation
  selected.value=e
  error.value=''
  exportStatus.value=''
  await nextTick()
  if(ticket!==generation || locked.value) return
  player.value?.showModal()
  if(!video(e)) return
  try{
    if(e.size<=8*1024*1024){
      const bytes=await invoke<ArrayBuffer>('preview_video',request)
      if(ticket!==generation || !player.value?.open || locked.value) return
      const type=/\.webm$/i.test(e.name)?'video/webm':/\.ogv$/i.test(e.name)?'video/ogg':'video/mp4'
      source.value=URL.createObjectURL(new Blob([bytes],{type}))
    }else{
      bridgeRequested=true
      playbackQueue=playbackQueue.then(async()=>{
        if(ticket!==generation) return
        const url=await invoke<string>('open_video',request)
        if(ticket!==generation || !player.value?.open || locked.value) return
        if(!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/[A-Za-z0-9_./-]+$/.test(url)) throw new Error()
        const parsed=new URL(url)
        if(!parsed.port || parsed.href!==url || parsed.pathname==='/') throw new Error()
        source.value=url
      }).catch(()=>{
        if(ticket===generation){
          detachMedia()
          mediaError.value='Impossible de charger cette vidéo.'
        }
      })
      await playbackQueue
    }
  }catch{
    if(ticket===generation) mediaError.value='Impossible de charger cette vidéo.'
  }
}
function playbackFailed(event:Event){
  if(event.target===media.value && source.value){
    detachMedia()
    mediaError.value='Lecture indisponible pour ce fichier ou ce codec.'
  }
}
</script>

<template>
<aside>
  <div class="brand"><span><Layers/></span>GUUU</div>
  <nav aria-label="Bibliothèque">
    <button :class="{active:!remote&&!recent&&!parent}" @click="navigate()"><FolderOpen/>Mes fichiers</button>
    <button :class="{active:recent}" @click="navigate('',true)"><Clock3/>Récents</button>
    <button :class="{active:remote}" :aria-pressed="remote" @click="navigate('',false,true)"><Cloud/>S3</button>
  </nav>
  <h2>Espaces</h2>
  <button class="space" @click="navigate()"><HardDrive/>Cet ordinateur<LockKeyhole v-if="locked"/></button>
  <div class="tree">
    <button v-for="e in folders" :key="e.id" :class="{active:parent===e.id}" @click="navigate(e.id)"><Folder/><span>{{ e.name }}</span></button>
  </div>
  <footer>
    <div><ShieldCheck/> {{ locked?'Espace verrouillé':native?'Chiffrement local':'Aperçu web' }}</div>
    <small>{{ locked?'Accès protégé':native?total+' de fichiers':'Stockage indisponible' }}</small>
  </footer>
</aside>
<main>
<header>
  <label class="search"><Search/><input type="search" aria-label="Rechercher" placeholder="Rechercher" v-model="query" :disabled="locked || busy"></label>
  <button title="Actualiser" aria-label="Actualiser" :disabled="!native||locked||busy" @click="run('list')"><RefreshCw/></button>
  <button v-if="!locked" class="outline" :disabled="!native||busy" @click="run('lock')"><LockKeyhole/>Verrouiller</button>
</header>
<section :aria-busy="busy">
  <div v-if="!native" class="notice"><CloudOff/>Aperçu web · {{ preview }}</div>
  <div v-if="exportStatus" class="notice" role="status"><Download/>{{ exportStatus }}</div>
  <div v-if="error && !copyDialog?.open && !modal?.open && !player?.open" role="alert">{{ error }}</div>
  <div v-if="!remote" class="breadcrumbs"><button @click="navigate()">Cet ordinateur</button>
    <template v-for="e in path.slice(0,-1)" :key="e.id"><ChevronRight/><button @click="navigate(e.id)">{{ e.name }}</button></template>
  </div>
  <div class="heading"><h1>{{ title }}</h1>
    <template v-if="!recent && !remote">
      <button class="outline" :disabled="locked||busy" @click="openFolder"><FolderPlus/>Nouveau dossier</button>
      <button class="primary" :disabled="locked||busy||!native" @click="run('import_file')"><Upload/>Importer</button>
    </template>
  </div>
  <div class="filters">
    <button v-for="f in filters.filter(f=>(!recent&&!remote)||f!=='Dossiers')" :key="f" :aria-pressed="filter===f" :disabled="locked||busy" @click="filter=f">{{ f }}</button>
    <button v-if="!recent" class="sort" :disabled="locked" @click="reverse=!reverse" :title="reverse?'Décroissant':'Croissant'"><ArrowUpZA v-if="reverse"/><ArrowDownAZ v-else/>Nom</button>
  </div>
  <div v-if="busy" class="empty" role="status"><RefreshCw/>Opération en cours…</div>
  <div v-else-if="locked" class="empty">
    <div class="art"><LockKeyhole/></div>
    <h3>Votre espace est verrouillé</h3>
    <p>Déverrouillez le trousseau local pour accéder à vos fichiers.</p>
    <button class="primary" @click="run('unlock')"><KeyRound/>Déverrouiller</button>
  </div>
  <div v-else-if="!visible.length" class="empty">
    <div class="art"><Search v-if="searching"/><Cloud v-else-if="remote"/><FolderPlus v-else/></div>
    <h3>{{ searching?'Aucun résultat':remote?'Aucune copie S3':recent?'Aucun fichier récent':parent?'Ce dossier est vide':'Votre espace est vide' }}</h3>
    <p>{{ searching?'Essayez un autre nom ou retirez les filtres.':remote?'Depuis Mes fichiers, choisissez « Copier vers S3 » sur un fichier local puis confirmez l’envoi.':recent?'Les fichiers importés apparaîtront ici.':native?'Créez un dossier ou importez un fichier depuis cet ordinateur.':'Dans l’application de bureau, créez un dossier ou importez vos premiers fichiers.' }}</p>
    <button v-if="searching" class="outline" @click="navigate(parent,recent,remote)">Effacer les filtres</button>
    <button v-else-if="recent||remote" class="outline" @click="navigate()">Voir mes fichiers</button>
    <button v-else class="soft" @click="openFolder"><FolderPlus/>Créer un dossier</button>
  </div>
  <div v-else class="list">
    <div class="row" v-for="e in visible" :key="e.id">
    <button @click="open(e)">
      <Folder v-if="e.folder"/><FileVideo v-else-if="video(e)"/><File v-else/>
      <span>{{ e.name }}</span><small>{{ new Date(e.modified*1000).toLocaleDateString('fr-FR') }}</small>
      <small>{{ e.folder?'Dossier':bytes(e.size) }}</small><Play v-if="video(e)"/><ChevronRight v-else-if="e.folder"/><Info v-else/>
    </button>
    <template v-if="!remote && !e.folder">
      <small v-if="e.copied" class="copied"><Cloud/>Copié sur S3</small>
      <button v-else-if="native" class="soft copy" aria-label="Copier vers S3" @click="confirmCopy(e)"><CloudUpload/>Copier vers S3</button>
    </template>
    <button v-if="native && !e.folder" class="outline export" aria-label="Exporter" @click="confirmExport(e)"><Download/>Exporter</button>
    </div>
  </div>
</section>
</main>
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
<dialog ref="copyDialog" aria-labelledby="copy-title" @cancel="busy && $event.preventDefault()" @close="pending=undefined;error=''">
  <form @submit.prevent="copy">
    <h3 id="copy-title">Copier vers S3</h3>
    <strong v-if="pending">{{ pending.name }} · {{ bytes(pending.size) }}</strong>
    <p>Une copie chiffrée sera envoyée au stockage S3 configuré sur cet ordinateur. Le fichier local sera conservé. Le transfert et le stockage peuvent être facturés.</p>
    <p v-if="busy" role="status">Envoi en cours…</p>
    <div v-if="error" role="alert">{{ error }}</div>
    <div class="actions">
      <button type="button" class="outline" autofocus :disabled="busy" @click="copyDialog?.close()">Annuler</button>
      <button class="primary" :disabled="busy || !native || !pending">Confirmer la copie</button>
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
<dialog ref="player" aria-labelledby="detail-title" @cancel.prevent="closePlayer" @close="!player?.open && releaseMedia()">
  <template v-if="selected">
    <div class="heading"><h3 id="detail-title">{{ selected.name }}</h3><button aria-label="Fermer" autofocus @click="closePlayer"><X/></button></div>
    <video v-if="source" ref="media" controls :src="source" :aria-label="selected.name" @error="playbackFailed"></video>
    <p v-else-if="video(selected) && !mediaError" role="status">Chargement de la vidéo…</p>
    <div v-if="mediaError" role="alert">{{ mediaError }}</div>
    <p>{{ bytes(selected.size) }} · {{ new Date(selected.modified*1000).toLocaleString('fr-FR') }}</p>
  </template>
</dialog>
</template>
