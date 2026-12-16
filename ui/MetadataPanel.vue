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
  }catch{
    error.value=action==='probe'?'Analyse locale impossible. Vérifiez le format et la disponibilité de FFprobe.':
      action==='search'?'Recherche impossible. Vérifiez le fournisseur et la connexion.':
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
    <form class="meta-form" @submit.prevent="request('search')">
      <label>Source<select id="metadata-provider" v-model="provider" :disabled="busy" @change="clearResults">
        <option v-for="source in providers" :key="source">{{source}}</option>
      </select></label>
      <label>Recherche externe<input id="metadata-query" type="search" v-model="query" :disabled="busy" @input="clearResults" placeholder="Titre, artiste ou sujet" autocomplete="off" spellcheck="false"></label>
      <button id="metadata-search" class="primary" :disabled="busy||!query.trim()"><Search/>Rechercher</button>
    </form>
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
    <h3>Champs enregistrés</h3>
    <p v-if="!groups.length">Aucune métadonnée enregistrée.</p>
    <details v-for="[group,tags] in groups" :key="group" class="meta-group" open>
      <summary>{{group}} · {{tags.length}}</summary>
      <dl><template v-for="(row,i) in tags" :key="i"><dt>{{row.key||row.group}}</dt><dd>{{row.value}}</dd></template></dl>
    </details>
  </dialog>
</template>
