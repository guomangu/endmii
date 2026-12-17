<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref} from 'vue'
import {invoke} from './ipc'
import {ArrowDownUp,Pause,Play,X} from '@lucide/vue'

defineProps<{disabled:boolean}>()
const labels={
  idle:'Aucun transfert',running:'Transfert en cours',paused:'Transfert en pause',
  complete:'Transfert terminé',cancelled:'Transfert annulé',failed:'Échec du transfert'
}
type Status={
  state:keyof typeof labels
  mode:'import'|'export'|''
  done:number
  total:number
  message:string
}
const dialog=ref<HTMLDialogElement>()
const form=ref<HTMLFormElement>()
const status=ref<Status>()
const mode=ref<'import'|'export'>('import')
const error=ref('')
const pending=ref(false)
const active=computed(()=>status.value?.state==='running'||status.value?.state==='paused')
let timer:number|undefined
let version=0

function size(value:number){
  const unit=Math.max(0,Math.min(5,Math.floor(Math.log(Math.max(1,value))/Math.log(1024))))
  return (value/1024**unit).toLocaleString('fr-FR',{maximumFractionDigits:1})+
    ' '+['o','Kio','Mio','Gio','Tio','Pio'][unit]
}
function clearForm(){
  form.value?.reset()
  mode.value='import'
  error.value=''
}
function reset(){
  version++
  clearTimeout(timer)
  clearForm()
  status.value=undefined
  pending.value=false
}
onMounted(()=>window.addEventListener('pagehide',reset))
onBeforeUnmount(()=>{
  window.removeEventListener('pagehide',reset)
  reset()
})

async function command(name:'background_status'|'background_start'|'background_control',args?:Record<string,unknown>){
  if(!dialog.value?.open||pending.value) return
  clearTimeout(timer)
  const ticket=++version
  pending.value=true
  error.value=''
  try{
    const result=await invoke<Status>(name,args)
    if(ticket!==version) return
    // Zenity returns the previous status on cancel. Keep the existing DOM
    // through the initial handshake so an invalid password can be corrected.
    if((result.state==='running' && result.message!=='Connexion au coffre…') ||
       result.state==='paused' ||
       (active.value && (result.state==='complete'||result.state==='cancelled'))) clearForm()
    status.value=result
    if(active.value) timer=window.setTimeout(()=>command('background_status'),1500)
  }catch{
    if(ticket!==version) return
    error.value=name==='background_start'?
      'Démarrage impossible. Vérifiez le compte portable, le dossier et la présence de Node.js 22 ou supérieur.':
      'Impossible de vérifier le transfert. Actualisez son état avant de continuer.'
  }finally{
    if(ticket===version) pending.value=false
  }
}
function open(){
  dialog.value?.showModal()
  void command('background_status')
}
function start(){
  if(!form.value||pending.value||active.value||!status.value) return
  const request=Object.fromEntries(new FormData(form.value))
  for(const name of ['url','region','username','accessKey','secretKey']){
    request[name]=String(request[name]).trim()
  }
  void command('background_start',{request})
}
function control(action:'pause'|'resume'|'cancel'){
  if(action==='cancel'&&!window.confirm('Annuler le transfert ? Les fichiers déjà transférés seront conservés.')) return
  void command('background_control',{action})
}
</script>

<template>
  <button id="background-open" class="outline" :disabled="disabled" @click="open"><ArrowDownUp/>Transferts en arrière-plan</button>
  <dialog ref="dialog" id="background-dialog" aria-labelledby="background-title" @close="reset">
    <div class="heading">
      <h2 id="background-title">Transferts en arrière-plan</h2>
      <button id="background-close" aria-label="Fermer" @click="dialog?.close()"><X/></button>
    </div>
    <p>Un seul transfert à la fois. Après le démarrage, vous pouvez fermer GUUU. Gardez votre session Linux ouverte et le dossier accessible.</p>
    <div v-if="status" id="background-status" :data-state="status.state">
      <strong role="status">{{labels[status.state]}}</strong>
      <span v-if="status.mode">{{status.mode==='import'?'Import vers le Drive':'Téléchargement sur cet ordinateur'}}</span>
      <progress v-if="active||status.total" aria-label="Progression du transfert" :value="status.total?status.done:undefined" :max="status.total||1"/>
      <span v-if="status.total">{{size(status.done)}} sur {{size(status.total)}}</span>
      <span v-if="status.message">{{status.message}}</span>
      <div v-if="active" class="actions">
        <button v-if="status.state==='running'" id="background-pause" class="outline" :disabled="pending" @click="control('pause')"><Pause/>Pause</button>
        <button v-else id="background-resume" class="primary" :disabled="pending" @click="control('resume')"><Play/>Reprendre</button>
        <button id="background-cancel" :disabled="pending" @click="control('cancel')">Annuler</button>
      </div>
    </div>
    <p v-else-if="pending" role="status">Vérification du transfert…</p>
    <div v-if="error">
      <p role="alert">{{error}}</p>
      <button class="outline" :disabled="pending" @click="command('background_status')">Actualiser l’état</button>
    </div>
    <form v-if="status" v-show="!active" :inert="pending||active" id="background-form" ref="form" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" @submit.prevent="start">
      <label class="wide">Opération
        <select name="mode" v-model="mode">
          <option value="import">Importer un dossier</option>
          <option value="export">Télécharger mon Drive</option>
        </select>
      </label>
      <small class="wide">{{mode==='import'?'Les fichiers sont importés à la racine du Drive sous le nom du dossier choisi, avec leur arborescence. Dossiers vides ignorés. 10 000 fichiers maximum. Ne modifiez pas le dossier pendant le transfert.':'Les fichiers seront déchiffrés sur cet ordinateur. Choisissez un dossier vide réservé à cet export ou resélectionnez le même dossier pour reprendre après interruption.'}}</small>
      <label class="wide">URL HTTPS du bucket S3
        <input name="url" type="url" required pattern="https://.+" spellcheck="false" autocapitalize="off" placeholder="https://bucket.s3.eu-west-1.amazonaws.com">
      </label>
      <label>Région (facultative)<input name="region" spellcheck="false" autocapitalize="off"></label>
      <label>Identifiant GUUU<input name="username" required spellcheck="false" autocapitalize="off"></label>
      <label>Clé d’accès S3<input type="password" name="accessKey" required autocomplete="off"></label>
      <label>Clé secrète S3<input type="password" name="secretKey" required autocomplete="off"></label>
      <label class="wide">Mot de passe GUUU<input type="password" name="password" required autocomplete="off"></label>
      <small class="wide">Compte portable existant uniquement. Connexion directe à S3 sans serveur intermédiaire. Les clés et le mot de passe ne sont pas enregistrés.</small>
      <button type="button" class="outline wide" id="background-clear" @click="clearForm">Tout effacer</button>
      <button id="background-start" class="primary wide" :disabled="pending">{{pending?'Ouverture…':'Choisir le dossier et démarrer'}}</button>
    </form>
  </dialog>
</template>
