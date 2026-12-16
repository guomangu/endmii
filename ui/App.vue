<script setup lang="ts">
import {computed,ref,nextTick,onBeforeUnmount} from 'vue'
import {invoke,isTauri} from '@tauri-apps/api/core'
import {Folder,FolderPlus,File,FileVideo,Clock3,ShieldCheck,HardDrive,Search,Upload,LockKeyhole,RefreshCw,ChevronRight,ArrowDownAZ,ArrowUpZA,X,Play,Info,Layers,FolderOpen,KeyRound,CloudOff} from '@lucide/vue'

type Entry = {id:string,parent:string,name:string,folder:boolean,size:number,modified:number}
const native = isTauri()
const locked = ref(native)
const busy = ref(false)
const error = ref('')
const entries = ref<Entry[]>([])
const parent = ref('')
const recent = ref(false)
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
const title = computed(()=>recent.value?'Récents':path.value.at(-1)?.name || 'Mes fichiers')
const visible = computed(()=>entries.value.filter(e=>
  (recent.value ? !e.folder : e.parent===parent.value) &&
  e.name.toLowerCase().includes(query.value.trim().toLowerCase()) &&
  (filter.value==='Tous' || (filter.value==='Dossiers' && e.folder) ||
  (filter.value==='Fichiers' && !e.folder) || (filter.value==='Vidéos' && video(e)))
).sort((a,b)=>recent.value ? b.modified-a.modified : Number(b.folder)-Number(a.folder) ||
  (reverse.value?-1:1)*a.name.localeCompare(b.name,'fr',{numeric:true})))
const bytes=(n:number)=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1}).format(n<1024?n:n<1048576?n/1024:n/1048576)+(n<1024?' o':n<1048576?' Kio':' Mio')
const total=computed(()=>bytes(entries.value.reduce((sum,e)=>sum+(e.folder?0:e.size),0)))
const searching=computed(()=>query.value.trim() || filter.value!=='Tous')
function navigate(id='',latest=false){
  if(busy.value) return
  parent.value=id
  recent.value=latest
  query.value=''
  filter.value='Tous'
  error.value=''
}
async function run(command:'unlock'|'lock'|'list'|'mkdir'|'import_file'){
  if(!native || busy.value) return
  busy.value=true
  error.value=''
  try{
    if(command==='lock'){
      closePlayer()
      await playbackQueue
      await invoke('lock')
      entries.value=[]
      parent.value=query.value=name.value=''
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
  const ticket=++generation
  selected.value=e
  error.value=''
  await nextTick()
  if(ticket!==generation || locked.value) return
  player.value?.showModal()
  if(!video(e)) return
  try{
    if(e.size<=8*1024*1024){
      const bytes=await invoke<ArrayBuffer>('preview_video',{id:e.id})
      if(ticket!==generation || !player.value?.open || locked.value) return
      const type=/\.webm$/i.test(e.name)?'video/webm':/\.ogv$/i.test(e.name)?'video/ogg':'video/mp4'
      source.value=URL.createObjectURL(new Blob([bytes],{type}))
    }else{
      bridgeRequested=true
      playbackQueue=playbackQueue.then(async()=>{
        if(ticket!==generation) return
        const url=await invoke<string>('open_video',{id:e.id})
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
    <button :class="{active:!recent&&!parent}" @click="navigate()"><FolderOpen/>Mes fichiers</button>
    <button :class="{active:recent}" @click="navigate('',true)"><Clock3/>Récents</button>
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
  <div v-if="error && !modal?.open && !player?.open" role="alert">{{ error }}</div>
  <div class="breadcrumbs"><button @click="navigate()">Cet ordinateur</button>
    <template v-for="e in path.slice(0,-1)" :key="e.id"><ChevronRight/><button @click="navigate(e.id)">{{ e.name }}</button></template>
  </div>
  <div class="heading"><h1>{{ title }}</h1>
    <template v-if="!recent">
      <button class="outline" :disabled="locked||busy" @click="openFolder"><FolderPlus/>Nouveau dossier</button>
      <button class="primary" :disabled="locked||busy||!native" @click="run('import_file')"><Upload/>Importer</button>
    </template>
  </div>
  <div class="filters">
    <button v-for="f in filters.filter(f=>!recent||f!=='Dossiers')" :key="f" :aria-pressed="filter===f" :disabled="locked||busy" @click="filter=f">{{ f }}</button>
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
    <div class="art"><Search v-if="searching"/><FolderPlus v-else/></div>
    <h3>{{ searching?'Aucun résultat':recent?'Aucun fichier récent':parent?'Ce dossier est vide':'Votre espace est vide' }}</h3>
    <p>{{ searching?'Essayez un autre nom ou retirez les filtres.':recent?'Les fichiers importés apparaîtront ici.':native?'Créez un dossier ou importez un fichier depuis cet ordinateur.':'Dans l’application de bureau, créez un dossier ou importez vos premiers fichiers.' }}</p>
    <button v-if="searching" class="outline" @click="navigate(parent,recent)">Effacer les filtres</button>
    <button v-else-if="recent" class="outline" @click="navigate()">Mes fichiers</button>
    <button v-else class="soft" @click="openFolder"><FolderPlus/>Créer un dossier</button>
  </div>
  <div v-else class="list">
    <button v-for="e in visible" :key="e.id" @click="open(e)">
      <Folder v-if="e.folder"/><FileVideo v-else-if="video(e)"/><File v-else/>
      <span>{{ e.name }}</span><small>{{ new Date(e.modified*1000).toLocaleDateString('fr-FR') }}</small>
      <small>{{ e.folder?'Dossier':bytes(e.size) }}</small><Play v-if="video(e)"/><ChevronRight v-else-if="e.folder"/><Info v-else/>
    </button>
  </div>
</section>
</main>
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
