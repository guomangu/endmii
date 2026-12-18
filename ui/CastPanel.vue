<script setup lang="ts">
import {computed,ref,onBeforeUnmount} from 'vue'
import {invoke,connected,desktop} from './ipc'
import {Cast,X,Play,Pause,Square,Radio} from '@lucide/vue'
import {format} from './formats'

type Item={id:string,name:string,parent:string,folder:boolean}
type Device={id:string,name:string,protocol:string}
type Command='play'|'pause'|'stop'|'volume'|'seek'
const props=defineProps<{entries:Item[],blocked:boolean}>()
const native=connected
const dialog=ref<HTMLDialogElement>()
const seconds=ref(3)
const outcomes={missing:'module absent',network:'réseau inaccessible',timeout:'délai dépassé',incompatible:'adresse incompatible',failed:'échec'}
const receivers=ref<Device[]>([])
const file=ref('')
const device=ref('')
const page=ref(1)
const minutes=ref(30)
const duration=computed(()=>minutes.value===720?'12 heures':minutes.value===180?'3 heures':'30 minutes')
const paused=ref(false)
const system=ref(false)
const uncertain=ref(false)
type CastStatus={state:'playing'|'paused'|'stopped'|'expired',system:boolean}
const consent=ref(false)
const sending=ref(false)
const working=ref(false)
const failure=ref('')
const status=ref('')
const position=ref<number>()
const volume=ref<number>()
const choices=computed(()=>{
  const byId=new Map(props.entries.map(e=>[e.id,e]))
  return props.entries.filter(e=>!!format(e)?.[1]).map(e=>{
    const names=[e.name]
    let folder=byId.get(e.parent)
    const seen=new Set<string>()
    while(folder && !seen.has(folder.id)){
      names.unshift(folder.name)
      seen.add(folder.id)
      folder=byId.get(folder.parent)
    }
    return {id:e.id,label:names.join(' / '),document:format(e)?.[0]==='Documents'}
  })
})
const selected=computed(()=>choices.value.find(e=>e.id===file.value))
const receiver=computed(()=>receivers.value.find(d=>d.id===device.value))
const ready=computed(()=>native && (minutes.value===30||minutes.value===180||(desktop&&minutes.value===720)) &&
  selected.value && receiver.value && consent.value &&
  (!selected.value.document || (Number.isSafeInteger(page.value) && page.value>=1)))
let timer:number|undefined
let poll:number|undefined
let session=0
let revision=0
function finish(expired:boolean){
  clear()
  status.value=expired?'Durée maximale atteinte. La session a expiré.':'Diffusion arrêtée.'
}
async function synchronize(){
  if(!desktop || !sending.value || working.value) return
  const ticket=++revision
  try{
    const result=await invoke<CastStatus>('cast_status')
    if(ticket!==revision || !sending.value) return
    if(result.state==='stopped'||result.state==='expired') return finish(result.state==='expired')
    paused.value=result.state==='paused'
    system.value=result.system
    uncertain.value=false
  }catch{
    if(ticket===revision) uncertain.value=true
  }finally{
    if(ticket===revision && sending.value) poll=window.setTimeout(synchronize,1500)
  }
}
function clear(){
  session++
  revision++
  window.clearTimeout(poll)
  paused.value=system.value=uncertain.value=false
  window.clearTimeout(timer)
  sending.value=consent.value=false
  device.value=file.value=failure.value=status.value=''
  receivers.value=[]
  position.value=volume.value=undefined
  page.value=1
  minutes.value=30
}
onBeforeUnmount(clear)
defineExpose({clear})

async function request(action:'discover'|'start'|Command,value=0){
  if(!native || working.value || props.blocked) return
  const ticket=session
  revision++
  window.clearTimeout(poll)
  working.value=true
  failure.value=status.value=''
  try{
    if(action==='discover'){
      receivers.value=[]
      device.value=''
      consent.value=false
      const result=await invoke<Device[]|{devices:Device[],states:Record<string,'ok'|keyof typeof outcomes>}>('cast_discover',{seconds:seconds.value})
      const found=Array.isArray(result)?result:result.devices
      if(session!==ticket) return
      receivers.value=found
      if(!Array.isArray(result)){
        status.value=Object.entries(result.states).map(([protocol,state])=>{
          const count=found.filter(d=>d.protocol===protocol).length
          return protocol+' · '+(state==='ok'?count+' détecté(s)':outcomes[state])
        }).join(' / ')
      }else if(!found.length) status.value='Aucun récepteur compatible trouvé sur le réseau local.'
    }else if(action==='start'){
      if(!ready.value || sending.value) return
      await invoke('cast_start',{id:file.value,device:device.value,page:selected.value?.document?page.value:0,consent:true,minutes:minutes.value})
      if(session!==ticket) return
      sending.value=true
      consent.value=false
      timer=window.setTimeout(()=>finish(true),minutes.value*60*1000)
    }else{
      if(!sending.value || !Number.isFinite(value) || value<0 || (action==='volume' && value>100)) return
      await invoke('cast_control',{action,value})
      if(ticket!==session) return
      if(action==='stop') clear()
      if(action==='pause'||action==='play') paused.value=action==='pause'
      status.value=action==='stop'?'Diffusion arrêtée.':'Commande envoyée.'
    }
  }catch{
    if(ticket===session){
      failure.value=action==='discover'?'Recherche impossible. Vérifiez GUUU_CAST_PYTHON, les dépendances et le réseau local.':
        action==='stop'?'Arrêt non confirmé. Verrouillez le coffre.':
        'Commande refusée ou indisponible. Vérifiez la compatibilité du récepteur et du format.'
    }
  }finally{
    working.value=false
    if(sending.value) void synchronize()
  }
}
</script>

<template>
  <button id="cast-open" :class="{active:sending}" :disabled="blocked" :title="sending?'Diffusion active':'Diffuser'" :aria-label="sending?'Diffusion active':'Diffuser'" @click="dialog?.showModal()"><Cast/></button>
  <div v-if="sending" id="cast-controls" :data-state="paused?'paused':'playing'" role="group" aria-label="Diffusion locale">
    <span role="status">{{uncertain?'État à vérifier':paused?'Diffusion en pause':'Diffusion en cours'}}</span>
    <button id="cast-toggle" :disabled="working||blocked" @click="request(paused?'play':'pause')">
      <Play v-if="paused"/><Pause v-else/>{{paused?'Reprendre':'Pause'}}
    </button>
    <button id="cast-stop-quick" :disabled="working||blocked" @click="request('stop')"><Square/>Arrêter</button>
    <small v-if="failure" role="alert">{{failure}}</small>
  </div>
  <dialog id="cast-dialog" ref="dialog" class="settings" aria-labelledby="cast-title" @close="consent=false;if(!sending && !working) minutes=30">
    <div class="heading"><h3 id="cast-title">Diffusion locale</h3><button id="cast-close" aria-label="Fermer" @click="dialog?.close()"><X/></button></div>
    <p v-if="!native" class="notice">Aperçu web · La recherche et la diffusion nécessitent le bureau déverrouillé.</p>
    <fieldset :disabled="!native || working || blocked">
      <template v-if="!sending">
        <label for="cast-file">Fichier du coffre</label>
        <select id="cast-file" v-model="file" @change="page=1;consent=false">
          <option value="" disabled>{{choices.length?'Choisir un fichier':'Aucun fichier compatible'}}</option>
          <option v-for="e in choices" :key="e.id" :value="e.id">{{e.label}}</option>
        </select>
        <template v-if="selected?.document">
          <label for="cast-page">Page à afficher</label>
          <input id="cast-page" type="number" step="1" min="1" v-model.number="page" @input="consent=false">
        </template>
        <label for="scan-time">Durée de recherche par protocole</label>
        <select id="scan-time" v-model.number="seconds">
          <option v-for="delay in [2,3,5]" :key="delay" :value="delay">{{delay}} s</option>
        </select>
        <button id="cast-discover" class="soft" @click="request('discover')"><Radio/>Rechercher sur le réseau local</button>
        <label for="cast-device">Récepteur</label>
        <select id="cast-device" v-model="device" @change="consent=false">
          <option value="" disabled>Choisir un appareil détecté</option>
          <option v-for="d in receivers" :key="d.id" :value="d.id">{{d.name}} · {{d.protocol}}</option>
        </select>
        <p>Utilisez un réseau de confiance. Vérifiez le nom du récepteur avant d’envoyer le contenu.</p>
        <label for="cast-duration">Durée maximale</label>
        <select id="cast-duration" v-model.number="minutes" @change="consent=false">
          <option :value="30">30 minutes</option>
          <option :value="180">3 heures</option>
          <option v-if="desktop" :value="720">12 heures</option>
        </select>
        <label class="cast-check"><input id="cast-consent" type="checkbox" v-model="consent" :disabled="!receiver || !selected">
          <span>J’autorise la diffusion en clair de <b>{{selected?.label || 'ce fichier'}}</b> sur le réseau local vers l’adresse IP de <b>{{receiver ? receiver.name+' · '+receiver.protocol : 'l’appareil sélectionné'}}</b> pendant {{duration}} maximum.</span>
        </label>
        <button id="cast-start" class="primary" :disabled="!ready" @click="request('start')"><Cast/>Diffuser</button>
      </template>
      <template v-else>
        <strong>{{selected?.label}}</strong>
        <p>Vers {{receiver?.name}} · {{receiver?.protocol}}<br>Durée maximale de {{duration}}.</p>
        <p id="cast-system" role="status">{{paused?'Diffusion en pause.':'Diffusion en cours.'}}
          <template v-if="desktop">Vous pouvez réduire GUUU.
            {{uncertain?'État du système indisponible.':system?'Les commandes multimédias du système sont disponibles.':'Les commandes restent accessibles dans GUUU.'}}
          </template>
          Fermer ce panneau laisse la diffusion active.
        </p>
        <div class="actions">
          <button id="cast-play" class="outline" @click="request('play')"><Play/>Lecture</button>
          <button id="cast-pause" class="outline" @click="request('pause')"><Pause/>Pause</button>
          <button id="cast-stop" class="primary" @click="request('stop')"><Square/>Arrêter</button>
        </div>
        <form @submit.prevent="request('volume',volume)">
          <label for="cast-volume">Volume (%)</label>
          <input id="cast-volume" type="number" v-model.number="volume" min="0" max="100" required>
          <button class="outline">Régler le volume</button>
        </form>
        <form @submit.prevent="request('seek',position)">
          <label for="cast-seek">Position (secondes)</label>
          <input id="cast-seek" type="number" v-model.number="position" min="0" required>
          <button class="outline">Aller à</button>
        </form>
        <p>Les commandes disponibles dépendent du protocole et du contenu.</p>
      </template>
    </fieldset>
    <p v-if="working" role="status">Communication en cours…</p>
    <div v-else-if="failure" role="alert">{{failure}}</div>
    <p v-else-if="status" role="status">{{status}}</p>
  </dialog>
</template>
