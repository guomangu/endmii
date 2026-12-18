<script setup lang="ts">
import {computed,ref,onMounted,watch,nextTick} from 'vue'
import {format,extracted} from './formats'
import {desktop,invoke} from './ipc'
import {Fingerprint,FolderPlus,RefreshCw,FileText,ShieldCheck,Paperclip} from '@lucide/vue'

type Role='owner'|'reader'|'contributor'
type Space={id:string,destination:string}
type Attachment={name:string,size:number}
type Local=Attachment & {id:string,parent:string,folder:boolean}
type View=Space & {media:Attachment[],role:Role,owner:string,sequence:number,members:{fingerprint:string,role:Role}[],files:string[]}
type Reply={card:string,fingerprint:string,spaces:Space[],view?:View,result?:string}
type Action='list'|'inspect'|'create'|'join'|'view'|'submit'|'accept'|'read'|'revoke'|'attach'
const props=defineProps<{entries:Local[],blocked:boolean,destinations:{id:string,label:string}[]}>()
const emit=defineEmits<{busy:[value:boolean],media:[id:string,file:Attachment]}>()
const attachment=ref('')
const sizeLabel=(size:number)=>size.toLocaleString('fr-FR')+' octets'
function rejection(file:Local){
  if(file.size<1) return 'Fichier vide'
  const type=format(file)?.[1]
  if(!type || type===extracted) return 'Format non pris en charge'
  if(type.startsWith('audio/') || type.startsWith('video/')){
    return file.size>50*1024**3 ? 'Maximum 50 Gio' : ''
  }
  const max=type==='text/plain'?2:16
  return file.size>max*1024**2 ? 'Maximum '+max+' Mio' : ''
}
const choices=computed(()=>{
  const byId=new Map(props.entries.map(e=>[e.id,e]))
  return props.entries.filter(e=>!e.folder).map(e=>{
    const names=[e.name]
    let folder=byId.get(e.parent)
    const seen=new Set<string>()
    while(folder && !seen.has(folder.id)){
      names.unshift(folder.name)
      seen.add(folder.id)
      folder=byId.get(folder.parent)
    }
    return {id:e.id,path:names.join(' / '),size:e.size,reason:rejection(e)}
  }).sort((a,b)=>a.path.localeCompare(b.path,'fr'))
})
const chosen=computed(()=>choices.value.find(e=>e.id===attachment.value && !e.reason))
const labels:Record<Role,string>={owner:'Propriétaire',reader:'Lecture',contributor:'Contribution'}
const state=ref<Reply>()
const view=ref<View>()
const destination=ref('')
const label=(id:string)=>props.destinations.find(d=>d.id===id)?.label
watch(()=>props.destinations,(ds,previous)=>{
  if(!previous && ds.length===1) destination.value=ds[0].id
  else if(!ds.some(d=>d.id===destination.value)) destination.value=''
  if(view.value && !ds.some(d=>d.id===view.value?.destination)){
    view.value=undefined
    result.value=undefined
    reset()
    warning.value='Destination de cet espace indisponible. Reconnectez-la dans Réglages.'
  }
},{immediate:true})
const waiting=ref(false)
const warning=ref('')
const message=ref('')
const invitation=ref('')
const owner=ref('')
const linuxDesktop=desktop && /Linux/i.test(navigator.platform) && !/Android/i.test(navigator.userAgent)
const name=ref('')
const text=ref('')
const size=computed(()=>new TextEncoder().encode(text.value).length)
const deposit=ref('')
const revoke=ref('')
const dialog=ref<HTMLDialogElement>()
const output=ref<HTMLElement>()
const result=ref<{title:string,value:string,plain:boolean}>()
const valid=(value:string)=>/^[a-f0-9]{64}$/.test(value.trim())
const notices:Partial<Record<Action,string>>={
  create:'Espace créé.',join:'Espace rejoint.',accept:'Dépôt accepté et publié.',revoke:'Accès révoqué pour les prochaines publications.'
}
function reset(){
  attachment.value=''
  name.value=text.value=deposit.value=''
}
async function run(action:Action,fields:Record<string,string>={}){
  if(waiting.value || props.blocked || (action==='attach' && !chosen.value)) return
  waiting.value=true
  emit('busy',true)
  warning.value=message.value=''
  result.value=undefined
  try{
    const reply=await invoke<Reply>('share',{request:{action,...fields}})
    state.value={card:reply.card,fingerprint:reply.fingerprint,spaces:reply.spaces}
    if(reply.view){
      if(view.value?.id!==reply.view.id || view.value.role!==reply.view.role) reset()
      view.value=reply.view
    }
    if(action==='join') invitation.value=owner.value=''
    if(action==='submit') text.value=name.value=''
    if(action==='attach') attachment.value=''
    if(action==='accept') deposit.value=''
    message.value=action==='view'?'Espace actualisé.':notices[action] || ''
    if(typeof reply.result==='string'){
      const title=(action==='submit'||action==='attach')?'Code à transmettre au propriétaire':action==='inspect'?'Empreinte annoncée · à vérifier séparément':fields.name
      result.value={title,value:reply.result,plain:action==='read'}
    }
  }catch{
    if(action==='view') {view.value=undefined;reset()}
    warning.value=action==='inspect'?'Invitation ou carte illisible. Vérifiez le code reçu.':'Opération refusée ou indisponible. Vérifiez les empreintes, la destination et les droits, puis actualisez.'
  }finally{
    waiting.value=false
    emit('busy',false)
    await nextTick()
    output.value?.scrollIntoView({block:'nearest'})
  }
}
async function openDrive(){
  if(!linuxDesktop || waiting.value || props.blocked) return
  waiting.value=true
  emit('busy',true)
  warning.value=message.value=''
  try { await invoke('open_portable') }
  catch { warning.value='Impossible d’ouvrir Mon Drive. Vérifiez votre installation de WebKitGTK 4.1.' }
  finally { waiting.value=false;emit('busy',false) }
}
function askRevoke(fingerprint:string){
  revoke.value=fingerprint
  dialog.value?.showModal()
}
function confirmRevoke(){
  if(!view.value || !revoke.value) return
  dialog.value?.close()
  void run('revoke',{id:view.value.id,expected:revoke.value})
}
onMounted(()=>run('list'))
</script>
<template>
<div class="share">
  <div class="heading"><h1>Partage</h1><button id="share-refresh" class="outline" :disabled="waiting || blocked" @click="view?run('view',{id:view.id}):run('list')"><RefreshCw/>Actualiser l’espace</button></div>
  <fieldset :disabled="waiting || blocked">
    <article>
      <h3>Partager une sélection temporaire</h3>
      <p>Les nouvelles invitations sont désactivées. GUUU ne peut pas vérifier que le fournisseur bloque l’accès aux autres espaces.</p>
      <p>Dans Mon Drive, connectez-vous au stockage des fichiers à partager. Ouvrez Fichiers, puis choisissez Sélectionner et Partager. Vérifiez le contenu et la durée du lien en lecture seule. Les fichiers de ce coffre local ne sont pas transférés automatiquement.</p>
      <button v-if="linuxDesktop" id="share-open-drive" class="primary" @click="openDrive">Ouvrir Mon Drive</button>
    </article>
    <div class="share-grid">
      <article>
        <h3><Fingerprint/>Mon appareil</h3>
        <label>Ma carte publique<textarea id="share-card" readonly :value="state?.card" @click="($event.target as HTMLTextAreaElement).select()"></textarea></label>
        <label>Mon empreinte<textarea id="share-fingerprint" readonly :value="state?.fingerprint"></textarea></label>
        <p>Comparez les empreintes en personne ou par un autre canal de confiance. Ne transmettez jamais de clé privée.</p>
      </article>
      <article>
        <h3><FolderPlus/>Espace historique</h3>
        <label>Destination S3<select id="share-destination" v-model="destination"><option value="" disabled>Choisir une destination</option><option v-for="d in destinations" :value="d.id" :key="d.id">{{d.label}}</option></select></label>
        <p v-if="!destinations.length">Configurez une destination S3 puis actualisez la liste.</p>
        <button id="share-create" class="soft" :disabled="!destination" @click="run('create',{destination})">Créer un espace privé</button>
        <label>Ancienne invitation reçue<textarea id="share-invitation" v-model.trim="invitation" @input="owner='';result=undefined" placeholder="Coller l’invitation"></textarea></label>
        <button class="soft" :disabled="!invitation" @click="run('inspect',{code:invitation})">Afficher l’empreinte annoncée</button>
        <label>Empreinte du propriétaire vérifiée séparément<input id="share-owner" v-model.trim="owner" autocomplete="off"></label>
        <button id="share-join" class="primary" :disabled="!destination||!invitation||!valid(owner)" @click="run('join',{destination,code:invitation,expected:owner})">Rejoindre</button>
      </article>
    </div>
    <h3>Mes espaces</h3>
    <p v-if="state&&!state.spaces.length">Créez un espace privé ou ouvrez une ancienne invitation vérifiée.</p>
    <div class="share-spaces">
      <button v-for="space in state?.spaces" :key="space.id" class="share-space" :class="{active:view?.id===space.id}" :disabled="!label(space.destination)" :title="space.id" @click="run('view',{id:space.id})">{{label(space.destination)||'Destination indisponible'}} · {{space.id.slice(0,12)}}</button>
    </div>
    <div v-if="waiting" role="status">Opération en cours…</div>
    <div v-else-if="warning" ref="output" role="alert">{{warning}}</div>
    <div v-else-if="message" ref="output" role="status" class="notice">{{message}}</div>
    <article v-if="result" ref="output" class="share-output">
      <h3>{{result.title}}</h3>
      <pre v-if="result.plain" id="share-result">{{result.value}}</pre>
      <textarea v-else id="share-result" :aria-label="result.title" readonly :value="result.value" @click="($event.target as HTMLTextAreaElement).select()"></textarea>
    </article>
    <template v-if="view">
      <article>
        <h3><ShieldCheck/>{{label(view.destination)||'Destination indisponible'}} · {{labels[view.role]}} · Révision {{view.sequence}}</h3>
        <p>Espace {{view.id}}</p><p>Propriétaire {{view.owner}}</p>
        <h3>Textes publiés</h3>
        <p v-if="!view.files.length">Aucun texte publié.</p>
        <button v-for="file in view.files" :key="file" class="share-read outline" @click="run('read',{id:view.id,name:file})"><FileText/>{{file}}</button>
      </article>
      <article>
        <h3><Paperclip/>Fichiers partagés</h3>
        <p v-if="!view.media?.length">Aucune pièce jointe publiée.</p>
        <button v-for="item in view.media" :key="item.name" class="share-media outline" @click="emit('media',view.id,item)">
          <FileText/><span>{{item.name}}</span><small>{{sizeLabel(item.size)}}</small>
        </button>
        <template v-if="view.role!=='reader'">
          <label>Fichier du coffre
            <select id="share-file" v-model="attachment" :disabled="!choices.length">
              <option value="" disabled>{{choices.length?'Choisir un fichier':'Importez un fichier dans Mes fichiers'}}</option>
              <option v-for="entry in choices" :key="entry.id" :value="entry.id" :disabled="!!entry.reason">{{entry.reason ? entry.reason+' · ' : ''}}{{entry.path}} · {{sizeLabel(entry.size)}}</option>
            </select>
          </label>
          <p v-if="chosen">{{chosen.path}} · {{sizeLabel(chosen.size)}}</p>
          <p>Le fichier sera envoyé chiffré sur S3. Transmettez le code au propriétaire pour qu’il publie la pièce jointe auprès de tous les membres.</p>
          <button id="share-attach" class="primary" :disabled="!chosen" @click="run('attach',{id:view.id,file:attachment})"><Paperclip/>Déposer le fichier</button>
        </template>
      </article>
      <div class="share-grid">
        <article v-if="view.role!=='reader'">
          <h3>Déposer un texte</h3>
          <label>Nom du document<input id="share-name" v-model.trim="name" maxlength="255"></label>
          <label>Texte brut<textarea id="share-text" rows="5" v-model="text"></textarea></label>
          <small>{{size}} / 65 536 octets · Le propriétaire doit accepter ce dépôt.</small>
          <button id="share-submit" class="primary" :disabled="!name||!size||size>65536" @click="run('submit',{id:view.id,name,text})">Déposer</button>
        </article>
        <article v-if="view.role==='owner'">
          <h3>Accepter un dépôt</h3>
          <label>Code du dépôt<input id="share-deposit" v-model.trim="deposit" autocomplete="off"></label>
          <p>Après acceptation, tous les membres pourront lire le texte ou le fichier.</p>
          <button id="share-accept" class="primary" :disabled="!deposit" @click="run('accept',{id:view.id,code:deposit})">Accepter et publier</button>
        </article>
      </div>
      <article v-if="view.members.length">
        <h3>Membres</h3>
        <div v-for="m in view.members" :key="m.fingerprint" class="share-member">
          <span>{{labels[m.role]}} · {{m.fingerprint}}</span>
          <button v-if="view.role==='owner' && m.fingerprint!==view.owner" class="outline share-revoke" @click="askRevoke(m.fingerprint)">Révoquer</button>
        </div>
      </article>
    </template>
  </fieldset>
  <dialog ref="dialog" aria-labelledby="share-revoke-title">
    <h3 id="share-revoke-title">Révoquer cet appareil ?</h3>
    <p>{{revoke}}</p>
    <p>Les copies déjà obtenues restent lisibles. Retirez aussi les droits S3 auprès du fournisseur.</p>
    <div class="actions"><button autofocus class="outline" @click="dialog?.close()">Annuler</button><button id="share-confirm" class="primary" @click="confirmRevoke">Confirmer la révocation</button></div>
  </dialog>
</div>
</template>
