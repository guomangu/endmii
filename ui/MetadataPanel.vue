<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {invoke} from '@tauri-apps/api/core'
import {X,Search} from '@lucide/vue'
import {flatten,type Metadata,type Tag} from './metadata'

type Hit={title:string,data:unknown,token:string}
const props=defineProps<{entry:{id:string,name:string,metadata?:Metadata},probe:boolean}>()
const emit=defineEmits<{close:[],updated:[entries:unknown[]]}>()
const dialog=ref<HTMLDialogElement>()
const providers=['MusicBrainz','iTunes','Open Opus','TVmaze','Kitsu','Wikidata']
const provider=ref(providers[0])
const query=ref('')
const hits=ref<Hit[]>([])
const busy=ref(false)
const error=ref('')
const status=ref('')
const groups=computed(()=>{
  const grouped=new Map<string,Tag[]>()
  for(const row of flatten(props.entry.metadata)){
    const tags=grouped.get(row.group)??[]
    tags.push(row)
    grouped.set(row.group,tags)
  }
  return Array.from(grouped)
})
const searchErrors=new Set([
  'Réponse de métadonnées invalide','Service de métadonnées indisponible',
  'Saisir une recherche de 1 à 160 caractères','Source inconnue','Recherche déjà en cours',
  'Attendez quelques secondes avant une nouvelle recherche','Quota du fournisseur atteint',
  'Recherche annulée.'
])
const labels=new Map(Object.entries({
  title:'Titre',artist:'Artiste',album:'Album',album_artist:'Artiste de l’album',date:'Date',
  track:'Numéro de piste',genre:'Genre',composer:'Compositeur',language:'Langue',encoder:'Encodeur',
  comment:'Commentaire',copyright:'Droits',creation_time:'Création',handler_name:'Gestionnaire',
  disc:'Disque',description:'Description',publisher:'Éditeur',lyrics:'Paroles'
}))
function duration(value?:string){
  const seconds=Math.round(Number(value))
  if(!Number.isFinite(seconds)||seconds<0) return ''
  return [Math.floor(seconds/3600), Math.floor(seconds/60)%60,seconds%60]
    .map(n=>String(n).padStart(2,'0')).join(':')
}
const details=computed(()=>{
  const rows=groups.value.find(([source])=>source==='FFprobe')?.[1]??[]
  const tracks=new Map<string,Map<string,string>>()
  const tags:{origin:string,label:string,value:string}[]=[]
  for(const row of rows){
    const stream=/^streams\[(\d+)\]\.(.+)$/.exec(row.key)
    if(stream){
      const fields=tracks.get(stream[1])??new Map<string,string>()
      fields.set(stream[2],row.value)
      tracks.set(stream[1],fields)
    }
    const key=/\.tags\.(.+)$/i.exec(row.key)?.[1]
    if(key) tags.push({origin:stream?'Piste '+(Number(stream[1])+1):'Fichier',label:labels.get(key.toLowerCase())??key,value:row.value})
  }
  const lines=Array.from(tracks,([index,fields])=>{
    const get=(key:string)=>fields.get(key)
    const type=get('codec_type')
    const name=type==='video'?'Vidéo':type==='audio'?'Audio':type==='subtitle'?'Sous-titres':type
    const resolution=get('width') && get('height') ? get('width')+' × '+get('height') : ''
    const hz=get('sample_rate') ? get('sample_rate')+' Hz' : ''
    const rate=Number(get('bit_rate'))>0 ? Math.round(Number(get('bit_rate'))/1000)+' kbit/s' : ''
    const layout=get('channel_layout') || (get('channels') ? get('channels')+' canaux' : '')
    return {index:Number(index)+1,name,codec:get('codec_name'),quality:[resolution,hz,layout,rate].filter(Boolean).join(' · ')}
  })
  const artists=groups.value.flatMap(([,tags])=>tags.filter(t=>/(^|\.)(artist|artistName|album_artist|artist-credit\[\d+\]\.name)$/i.test(t.key)).map(t=>t.value))
  const unique=(values:(string|undefined)[])=>Array.from(new Set(values.filter(Boolean))).join(' · ')
  const summary=[
    ['Durée',duration(rows.find(t=>t.key==='format.duration')?.value??rows.find(t=>t.key.endsWith('.duration'))?.value)],
    ['Qualité',unique(lines.map(l=>l.quality))],
    ['Codecs',unique(lines.map(l=>l.codec))],
    ['Artistes',unique(artists)]
  ].filter(([,value])=>value)
  return {summary,lines,tags}
})
function clearResults(){
  hits.value=[]
  status.value=error.value=''
}
async function request(action:'probe'|'search'|'attach',hit?:Hit){
  if(busy.value) return
  const id=props.entry.id
  busy.value=true
  error.value=status.value=''
  try{
    if(action==='search'){
      if(!query.value.trim()) return
      hits.value=[]
      hits.value=await invoke<Hit[]>('search_metadata',{provider:provider.value,query:query.value.trim()})
      if(!hits.value.length) status.value='Aucun résultat pour cette recherche.'
    }else{
      const data=action==='probe'
        ? await invoke<unknown[]>('probe_metadata',{id})
        : await invoke<unknown[]>('attach_metadata',{id,token:hit!.token})
      emit('updated',data)
      clearResults()
      status.value=action==='probe'?'Analyse terminée.':'Résultat associé à ce fichier.'
    }
  }catch(reason){
    error.value=action==='probe'?'Analyse locale impossible. Vérifiez le format et la disponibilité de FFprobe.':
      action==='search'?(typeof reason==='string' && searchErrors.has(reason)
        ? reason : 'Recherche indisponible. Vérifiez la connexion puis réessayez plus tard.'):
      'Association impossible. Relancez la recherche pour obtenir un nouveau résultat.'
  }finally{busy.value=false}
}
onMounted(()=>dialog.value?.showModal())
</script>

<template>
  <dialog id="metadata-dialog" ref="dialog" aria-labelledby="metadata-title" @cancel="busy && $event.preventDefault()" @close="emit('close')">
    <div class="heading"><h3 id="metadata-title">Métadonnées</h3><button id="metadata-close" :disabled="busy" aria-label="Fermer" @click="dialog?.close()"><X/></button></div>
    <strong>{{ entry.name }}</strong>
    <button v-if="probe" id="metadata-probe" class="soft" :disabled="busy" @click="request('probe')">Analyser avec FFprobe</button>
    <template v-if="details.summary.length">
      <h3>Résumé</h3>
      <div class="meta-summary">
        <div v-for="[label,value] in details.summary" :key="label"><small>{{label}}</small><strong>{{value}}</strong></div>
      </div>
    </template>
    <template v-if="details.lines.length">
      <h3>Pistes</h3>
      <dl><template v-for="line in details.lines" :key="line.index">
        <dt>{{line.index}} · {{line.name || 'Autre'}}</dt><dd>{{[line.codec,line.quality].filter(Boolean).join(' · ') || 'Non renseigné'}}</dd>
      </template></dl>
    </template>
    <details v-if="details.tags.length" class="meta-group" open>
      <summary>Tags intégrés · {{details.tags.length}}</summary>
      <dl><template v-for="(tag,i) in details.tags" :key="i">
        <dt>{{tag.label}} <small>{{tag.origin}}</small></dt><dd>{{tag.value}}</dd>
      </template></dl>
    </details>
    <h3>Enrichir la fiche</h3>
    <form class="meta-form" @submit.prevent="request('search')">
      <label>Source<select id="metadata-provider" v-model="provider" :disabled="busy" @change="clearResults">
        <option v-for="source in providers" :key="source">{{source}}</option>
      </select></label>
      <label>Recherche externe<input id="metadata-query" type="search" v-model="query" :disabled="busy" @input="clearResults" placeholder="Titre, artiste ou sujet" autocomplete="off" spellcheck="false"></label>
      <button id="metadata-search" class="primary" :disabled="busy||!query.trim()"><Search/>Rechercher</button>
    </form>
    <p>Les résultats distincts d’une même source sont conservés dans des groupes numérotés. Les doublons sont ignorés.</p>
    <p>Seul le texte saisi sera envoyé à {{provider}} lorsque vous lancerez la recherche.</p>
    <p v-if="provider==='TVmaze' || groups.some(([g])=>g.toLowerCase().includes('tvmaze'))">Source TVmaze · www.tvmaze.com · Licence CC BY-SA</p>
    <p v-if="busy" role="status">Opération en cours…</p>
    <p v-else-if="status" role="status">{{status}}</p>
    <div v-if="error" role="alert">{{error}}</div>
    <article v-for="(hit,i) in hits" :key="i" class="meta-hit">
      <details>
        <summary>{{hit.title}}</summary>
        <dl><template v-for="(row,j) in flatten({[provider]:hit.data})" :key="j">
          <dt>{{row.key||row.group}}</dt><dd>{{row.value}}</dd>
        </template></dl>
      </details>
      <button class="outline metadata-attach" :disabled="busy" @click="request('attach',hit)">Associer ce résultat</button>
    </article>
    <h3>Tous les champs par source</h3>
    <p v-if="!groups.length">Aucune métadonnée enregistrée.</p>
    <details v-for="[group,tags] in groups" :key="group" class="meta-group">
      <summary>{{group}} · {{tags.length}}</summary>
      <dl><template v-for="(row,i) in tags" :key="i"><dt>{{row.key||row.group}}</dt><dd>{{row.value}}</dd></template></dl>
    </details>
  </dialog>
</template>
