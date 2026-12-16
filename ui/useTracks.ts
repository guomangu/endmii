import {computed,nextTick,onBeforeUnmount,ref,watch,type Ref} from 'vue'
import {tracks,remuxMime} from './tracks'

type Item={id:string,name:string,size:number,metadata?:Record<string,unknown>}
type Loader={
  audioWindow:(node:HTMLMediaElement,id:string,index:number,fail:(message:string)=>void)=>()=>void
  subtitleWindow:(id:string,index:number,start:number)=>Promise<ArrayBuffer>
  audio:(id:string,index:number)=>Promise<ArrayBuffer>
  subtitle:(id:string,index:number|null,external:string|null)=>Promise<ArrayBuffer>
}

export function useTracks(media:Ref<HTMLMediaElement|undefined>,entry:Ref<Item|undefined>,loader:Loader){
  const streams=computed(()=>tracks(entry.value?.metadata))
  const audio=ref('original')
  const subtitle=ref('off')
  const alternate=ref('')
  const captions=ref('')
  const track=ref<HTMLTrackElement>()
  const audioError=ref('')
  const subtitleError=ref('')
  const audioBusy=ref(false)
  const subtitleBusy=ref(false)
  let stopAudio:(()=>void)|undefined
  let subtitleStart:number|undefined
  const large=()=> (entry.value?.size??0)>256*1024**2
  let audioRequest=0
  let subtitleRequest=0
  let pendingSubtitle=Promise.resolve()
  let restore:{time:number,playing:boolean}|undefined
  function applyCaptions(){
    const node=media.value
    if(!node) return
    const active=captions.value?track.value?.track:undefined
    for(const text of Array.from(node.textTracks)){
      if(text.kind!=='subtitles' && text.kind!=='captions') continue
      const mode=text===active?'showing':'disabled'
      if(text.mode!==mode) text.mode=mode
    }
  }
  watch(media,(node,_,cleanup)=>{
    if(!node) return
    const list=node.textTracks
    list.addEventListener('addtrack',applyCaptions)
    list.addEventListener('change',applyCaptions)
    applyCaptions()
    cleanup(()=>{
      list.removeEventListener('addtrack',applyCaptions)
      list.removeEventListener('change',applyCaptions)
    })
  })
  function replaceAudio(url:string){
    const node=media.value
    if(node && !restore) restore={time:node.currentTime,playing:!node.paused && !node.ended}
    const previous=alternate.value
    alternate.value=url
    if(previous) URL.revokeObjectURL(previous)
  }
  async function loaded(){
    applyCaptions()
    const node=media.value
    const snapshot=restore
    if(!node || !snapshot || node.currentSrc!==node.src) return
    restore=undefined
    try{
      node.currentTime=snapshot.time
      if(snapshot.playing) await node.play()
      else node.pause()
    }catch{
      if(node===media.value && node.getAttribute('src')) audioError.value='Reprenez la lecture manuellement.'
    }
  }
  function audioFailed(){
    if(!alternate.value) return false
    audio.value='original'
    audioError.value='Format audio incompatible. Retour à la source originale.'
    replaceAudio('')
    return true
  }
  async function chooseAudio(value:string){
    const current=entry.value
    if(!current || !media.value) return
    stopAudio?.()
    stopAudio=undefined
    const ticket=++audioRequest
    audioError.value=''
    audioBusy.value=false
    if(value==='original'){
      audio.value=value
      if(alternate.value) replaceAudio('')
      return
    }
    const selected=streams.value.find(t=>t.type==='audio' && String(t.index)===value)
    if(!selected) return
    if(large()){
      audio.value=value
      stopAudio=loader.audioWindow(media.value,current.id,selected.index,message=>{
        if(ticket!==audioRequest) return
        audioError.value=message
        audio.value='original'
        stopAudio?.()
        stopAudio=undefined
      })
      return
    }
    audioBusy.value=true
    const previous=audio.value
    audio.value=value
    try{
      const data=await loader.audio(current.id,selected.index)
      if(ticket!==audioRequest) return
      replaceAudio(URL.createObjectURL(new Blob([data],{type:new Uint8Array(data)[0]===0x1a?'video/webm':remuxMime(current.name)})))
    }catch{
      if(ticket===audioRequest){
        audio.value=previous
        audioError.value='Piste audio indisponible. Vérifiez le format et la taille du média.'
      }
    }finally{if(ticket===audioRequest) audioBusy.value=false}
  }
  function updateSubtitleWindow(){
    if(subtitleStart===undefined || !media.value || subtitleBusy.value) return
    const now=media.value.currentTime
    if(!media.value.ended && (now<subtitleStart || now>=subtitleStart+118)) void chooseSubtitle(subtitle.value,true)
  }
  function disableCaptions(){
    subtitleStart=undefined
    if(captions.value) URL.revokeObjectURL(captions.value)
    captions.value=''
    subtitle.value='off'
    applyCaptions()
  }
  function subtitleFailed(event:Event){
    if(event.target!==track.value || !captions.value) return
    disableCaptions()
    subtitleError.value='Sous-titres WebVTT illisibles.'
  }
  async function chooseSubtitle(value:string,refresh=false){
    const current=entry.value
    if(!current || !media.value) return
    const ticket=++subtitleRequest
    subtitleError.value=''
    subtitleBusy.value=false
    if(!refresh) disableCaptions()
    if(value==='off') return
    const external=value.startsWith('external:')?value.slice(9):null
    const index=streams.value.find(t=>t.type==='subtitle' && String(t.index)===value)?.index??null
    if(!external && index===null) return
    subtitle.value=value
    subtitleBusy.value=true
    try{
      await pendingSubtitle
      if(ticket!==subtitleRequest || !media.value) return
      const start=Math.floor(media.value.currentTime)
      const windowed=index!==null && large()
      const request=windowed
        ? loader.subtitleWindow(current.id,index,start)
        : loader.subtitle(current.id,index,external)
      pendingSubtitle=request.then(()=>{},()=>{})
      const bytes=await request
      if(ticket!==subtitleRequest) return
      if(windowed){
        subtitleStart=start
        const now=media.value.currentTime
        if(now<start || now>=start+118) return
      }
      if(captions.value) URL.revokeObjectURL(captions.value)
      captions.value=URL.createObjectURL(new Blob([bytes],{type:'text/vtt;charset=utf-8'}))
      await nextTick()
      if(ticket===subtitleRequest) applyCaptions()
    }catch{
      if(ticket===subtitleRequest){
        disableCaptions()
        subtitleError.value='Sous-titres indisponibles. Vérifiez le format et la source.'
      }
    }finally{
      if(ticket===subtitleRequest){
        subtitleBusy.value=false
        updateSubtitleWindow()
      }
    }
  }
  function resetTracks(){
    audioRequest++
    stopAudio?.()
    stopAudio=undefined
    subtitleRequest++
    restore=undefined
    audio.value='original'
    audioError.value=subtitleError.value=''
    audioBusy.value=subtitleBusy.value=false
    if(alternate.value) URL.revokeObjectURL(alternate.value)
    alternate.value=''
    disableCaptions()
  }
  onBeforeUnmount(resetTracks)
  return {updateSubtitleWindow,streams,audio,subtitle,alternate,captions,track,audioError,subtitleError,audioBusy,subtitleBusy,
    loaded,audioFailed,subtitleFailed,applyCaptions,chooseAudio,chooseSubtitle,resetTracks}
}
