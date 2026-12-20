<script setup lang="ts">
import {ref} from 'vue'
import {Cast,X,FolderOpen} from '@lucide/vue'
import {desktop,web} from './ipc'

defineProps<{blocked:boolean}>()
const emit=defineEmits<{openDrive:[]}>()
const dialog=ref<HTMLDialogElement>()
function clear(){dialog.value?.close()}
defineExpose({clear})
</script>

<template>
  <button id="cast-open" :disabled="blocked" title="Diffuser" aria-label="Diffuser" @click="dialog?.showModal()"><Cast/></button>
  <dialog id="cast-dialog" ref="dialog" class="settings" aria-labelledby="cast-title">
    <div class="heading">
      <h3 id="cast-title">Diffusion chiffrée</h3>
      <button id="cast-close" aria-label="Fermer" @click="clear"><X/></button>
    </div>
    <p>Dans Mon Drive, ouvrez le film MP4 du coffre S3 et choisissez <strong>Diffuser</strong>. Vérifiez le téléviseur avant de lancer la lecture.</p>
    <p>Ce lecteur local ne transmet aucun fichier. Un récepteur GUUU compatible est nécessaire.</p>
    <button v-if="desktop" class="primary" :disabled="blocked" @click="clear();emit('openDrive')"><FolderOpen/>Ouvrir Mon Drive</button>
    <a v-else-if="web" href="/portable/" target="_blank" rel="noopener noreferrer">Ouvrir Mon Drive dans un nouvel onglet</a>
  </dialog>
</template>
