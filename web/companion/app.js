import {attachWindow,systemPlayback,canRoute,routeMedia} from './windows.js'
let token = location.hash.slice(1)
history.replaceState(null, '', location.pathname)
const $ = id => document.getElementById(id)
let deadline = Date.now() + 600000
const valid = value => /^[a-f0-9]{64}$/.test(value)
const dialog = $('viewer')
const footer = document.querySelector('footer')
const types = new Map()
const icons = {
  video: 'M3 5h18v14H3z M10 9l5 3-5 3z',
  audio: 'M9 18V6l11-3v12 M9 18a3 3 0 1 1-3-3h3 M20 15a3 3 0 1 1-3-3h3',
  image: 'M3 3h18v18H3z M3 17l6-6 4 4 3-3 5 5 M15 8h1',
  doc: 'M5 2h10l4 4v16H5z M9 11h6 M9 15h6 M14 2v5h5'
}
for (const [label, kind, supported, extra] of [
  ['Vidéos','video','webm mp4 ogv m4v mkv','avi mov wmv mpeg mpg m2ts flv 3gp vob'],
  ['Musique','audio','wav mp3 ogg oga opus flac m4a aac','wma aif aiff alac ape mid midi amr mka'],
  ['Images','image','png jpg jpeg gif webp','heic heif tif tiff avif bmp ico svg dng raw jxl'],
  ['Documents','doc','txt md json csv log pdf docx pptx xlsx odt ods odp','doc xls ppt rtf epub html htm pages numbers key']
]) {
  for (const ext of supported.split(' ')) types.set(ext,{label,kind,ext})
  for (const ext of extra.split(' ')) types.set(ext,{label,kind})
}
let entries = [], category = 'Tous', direction = 1, active, blob, current, page, libraryRequest
function icon(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path = document.createElementNS(svg.namespaceURI,'path')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  svg.classList.add(kind)
  path.setAttribute('d',icons[kind])
  svg.append(path)
  return svg
}
function element(tag,text) {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
function size(n) {
  const units = ['o','Kio','Mio','Gio','Tio']
  let i = 0
  while (n >= 1024 && i < 4) { n /= 1024; i++ }
  return n.toLocaleString('fr',{maximumFractionDigits:1})+' '+units[i]
}
const fold = s => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
const collator = new Intl.Collator('fr',{numeric:true,sensitivity:'base'})
const filters=[]
function* fields(value,path=''){
  if(value!==null && typeof value==='object'){
    const pairs=Object.entries(value)
    if(!pairs.length) yield [path,Array.isArray(value)?'[]':'{}']
    for(const [name,item] of pairs){
      const key=Array.isArray(value)?path+'['+name+']':path?path+'.'+name:name
      yield* fields(item,key)
    }
  }else yield [path,String(value)]
}
function matches(file){
  return filters.every(([key,value])=>{
    for(const [path,text] of fields(file.metadata||{})){
      if(fold(path).includes(fold(key)) && fold(text).includes(fold(value)))return true
    }
    return false
  })
}
function showFields(file){
  const groups=Object.entries(file.metadata||{})
  const target=$('fields')
  target.replaceChildren()
  $('metadata').open=false
  if(!groups.length)target.append(element('p','Aucune métadonnée enregistrée.'))
  for(const [name,data] of groups){
    const group=element('details','')
    group.append(element('summary',name))
    group.ontoggle=()=>{
      if(!group.open||group.querySelector('dl'))return
      const list=element('dl','')
      for(const [key,value] of fields(data))list.append(element('dt',key),element('dd',value))
      group.append(list)
    }
    target.append(group)
  }
}
function resetRules(){
  $('rule-status').textContent=''
  filters.length=0
  $('criteria').replaceChildren()
  $('metadata-key').value=$('metadata-value').value=''
}
$('metadata-reset').onclick=()=>{resetRules();render()}
document.querySelector('.rules').onsubmit=event=>{
  event.preventDefault()
  const key=$('metadata-key'),value=$('metadata-value')
  const hint=$('rule-status')
  if(!key.value.trim()&&!value.value.trim()){
    hint.textContent='Saisissez une clé ou une valeur.'
    key.focus()
    return
  }
  if(filters.some(([k,v])=>fold(k)===fold(key.value.trim()) && fold(v)===fold(value.value.trim()))){
    hint.textContent='Ce critère est déjà actif.'
    return
  }
  hint.textContent=''
  filters.push([key.value.trim(),value.value.trim()])
  $('criteria').append(element('span',[key.value,value.value].filter(Boolean).join(' · ')))
  key.value=value.value=''
  render()
}
let displayed=[]
const positions=new Map()
function render() {
  const query = fold($('search').value.trim())
  const files = entries.filter(f => (category==='Tous'||f.label===category) && fold(f.name).includes(query) && matches(f))
  displayed=files
  files.sort((a,b)=>direction*collator.compare(a.name,b.name))
  $('status').textContent = files.length+' fichier'+(files.length===1?'':'s')+' · '+size(files.reduce((sum,f)=>sum+f.size,0))
  const rows = document.createDocumentFragment()
  for (const f of files) {
    const row = element('button','')
    row.className='file'
    row.title=f.name
    const name=document.createElement('span')
    name.append(icon(f.kind),element('bdi',f.name))
    row.append(name,element('small',new Date(f.modified*1000).toLocaleDateString('fr')),element('small',size(f.size)))
    row.onclick=()=>openFile(f)
    rows.append(row)
  }
  if (!files.length) rows.append(element('p',entries.length?'Aucun résultat. Essayez un autre nom ou une autre catégorie.':'Aucun fichier copié sur S3.'))
  $('files').replaceChildren(rows)
}
for (const label of ['Tous','Vidéos','Musique','Images','Documents','Autres']) {
  const button=element('button',label)
  button.setAttribute('aria-pressed',String(label===category))
  button.onclick=()=>{
    category=label
    for(const child of $('categories').children) child.setAttribute('aria-pressed',String(child===button))
    render()
  }
  $('categories').append(button)
}
$('search').oninput=render
$('sort').onclick=()=>{direction*=-1;$('sort').setAttribute('aria-label',direction===1?'Trier par nom décroissant':'Trier par nom croissant');$('sort').textContent=direction===1?'A → Z':'Z → A';render()}
function compact(mini){
  if(dialog.open)dialog.close()
  dialog.classList.toggle('mini',mini)
  $('mini').setAttribute('aria-label',mini?'Restaurer le lecteur':'Réduire le lecteur')
  $('mini').textContent=mini?'↗':'↘'
  if(mini)dialog.show()
  else dialog.showModal()
  dialog.scrollTop=0
  $('mini').focus({preventScroll:true})
}
$('mini').onclick=()=>compact(!dialog.classList.contains('mini'))
let cleanupTracks
function clearPreview(){
  $('mini').hidden=$('controls').hidden=$('zoom').hidden=true
  $('controls').querySelectorAll('button,select').forEach(el=>{el.onclick=el.onchange=null})
  cleanupTracks?.()
  cleanupTracks=undefined
  $('tracks').replaceChildren()
  active?.abort()
  active=null
  const media=dialog.querySelector('audio,video')
  if(media){media.onerror=null;media.pause();media.removeAttribute('src');media.load()}
  $('content').replaceChildren()
  if(blob) URL.revokeObjectURL(blob)
  blob=null
  footer.hidden=true
}
function closeViewer(){
  clearPreview()
  $('queue').replaceChildren()
  $('queue').onchange=$('file-prev').onclick=$('file-next').onclick=null
  current=null
  $('fields').replaceChildren()
  $('title').textContent=''
  if(dialog.open) dialog.close()
  dialog.classList.remove('mini')
  $('mini').setAttribute('aria-label','Réduire le lecteur')
  $('mini').textContent='↘'
}
function end(){
  token=''
  clearInterval(timer)
  clearInterval(heartbeat)
  $('theme-status').textContent=''
  libraryRequest?.abort()
  closeViewer()
  entries=displayed=[]
  positions.clear()
  resetRules()
  $('search').value=''
  $('files').replaceChildren()
  $('library').hidden=true
  $('refresh').disabled=$('end').disabled=true
  $('clock').textContent=''
  $('status').textContent='Session fermée. Ouvrez un nouveau lien depuis GUUU.'
}
function tick(){
  const s=Math.ceil((deadline-Date.now())/1000)
  if(s<=0 || !valid(token)) return end()
  $('clock').textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0')
}
const timer=setInterval(tick,1000)
$('end').onclick=()=>{
  const revocation=request('/end',undefined,'POST')
  end()
  revocation.catch(()=>{
    $('status').textContent='Vue fermée. Arrêt du serveur non confirmé. Fermez la session depuis GUUU.'
  })
}
$('close').onclick=closeViewer
dialog.oncancel=e=>{e.preventDefault();closeViewer()}
window.addEventListener('pagehide',end)
document.addEventListener('visibilitychange',()=>{if(token) tick()})
async function request(path,signal,method="GET"){
  if(!valid(token)||Date.now()>=deadline){end();throw Error()}
  const response=await fetch(path,{method,keepalive:path==='/end',headers:{Authorization:'Bearer '+token},cache:'no-store',credentials:'omit',redirect:'error',signal})
  if(path!=='/end' && (!token || Date.now()>=deadline || [401,403].includes(response.status))){end();throw Error()}
  if(!response.ok) throw Error()
  return response
}
async function refresh(){
  $('refresh').disabled=true
  libraryRequest=new AbortController()
  try{
    const files=await (await request('/library',libraryRequest.signal)).json()
    if(!token) return
    entries=files.filter(f=>valid(f.id)&&f.copied&&!f.folder).map(f=>{
      const ext=/\.([^.]+)$/.exec(f.name)?.[1].toLowerCase()
      return {...f,...(types.get(ext)||{kind:'doc',label:'Autres'})}
    })
    $('library').hidden=false
    render()
  }catch{if(token) $('status').textContent='Bibliothèque inaccessible. Vérifiez la session GUUU puis actualisez.'}
  finally{$('refresh').disabled=!token}
}
$('refresh').onclick=refresh
function canPreview(file){
  return file.ext && (file.kind==='audio'||file.kind==='video'||
    file.size<=previewLimit(file)*1048576)
}
function previewLimit(file){
  return ['txt','md','csv','log','json'].includes(file.ext)?2:16
}
function openFile(file,group=displayed.filter(canPreview)){
  if(dialog.classList.contains('mini'))compact(false)
  const index=group.indexOf(file)
  const queue=$('queue')
  queue.replaceChildren(...group.map((item,i)=>new Option((i+1)+' · '+item.name,i)))
  queue.selectedIndex=index
  queue.parentElement.hidden=index<0 || group.length<2
  queue.onchange=()=>openFile(group[queue.selectedIndex],group)
  $('file-prev').disabled=index<=0
  $('file-next').disabled=index>=group.length-1
  $('file-prev').onclick=()=>openFile(group[index-1],group)
  $('file-next').onclick=()=>openFile(group[index+1],group)
  $('metadata').open=false
  dialog.dataset.kind=file.kind
  current=file
  showFields(file)
  $('title').textContent=file.name
  if(!dialog.open)dialog.showModal()
  dialog.scrollTop=0
  show(file.ext==='pdf'?1:0)
}
$('previous').onclick=()=>show(page-1)
$('next').onclick=()=>show(page+1)
async function show(number){
  clearPreview()
  const controller=active=new AbortController()
  const f=current, out=$('content')
  out.scrollTop=out.scrollLeft=0
  const failure=()=>{
    if(active!==controller)return
    clearPreview()
    const retry=element('button','Réessayer')
    retry.onclick=()=>show(number)
    out.append(element('p','Lecture impossible. Vérifiez le format et la connexion à GUUU.'),retry)
  }
  const stream=f.kind==='video'||f.kind==='audio'
  const limit=previewLimit(f)
  if(!f.ext||(!stream&&f.size>limit*1048576)){
    out.textContent=!f.ext?'Ce format ne dispose pas d’un aperçu.':'Aperçu limité à '+limit+' Mio.'
    return
  }
  out.textContent='Chargement…'
  try{
    if(stream){
      const ticket=(await (await request('/ticket/'+f.id,controller.signal)).text()).trim()
      if(active!==controller)return
      if(!valid(ticket))throw Error()
      const media=document.createElement(f.kind)
      media.controls=true
      media.playsInline=true
      media.src='/media/'+ticket
      out.replaceChildren(media)
      cleanupTracks=trackControls(media,f,controller)
      setupMedia(media,f,controller.signal)
      return
    }
    const data=await (await request('/preview/'+f.id+'/'+number,controller.signal)).arrayBuffer()
    if(active!==controller)return
    if(number||f.kind==='image'){
      if(number){
        const pages=new DataView(data).getUint32(0,true)
        if(number>pages)throw Error()
        page=number
        $('page').textContent=page+' / '+pages
        $('previous').disabled=page===1
        $('next').disabled=page===pages
        footer.hidden=false
        out.scrollTop=0
      }
      const mime=number?'png':f.ext==='jpg'?'jpeg':f.ext
      blob=URL.createObjectURL(new Blob([number?data.slice(4):data],{type:'image/'+mime}))
      const img=new Image()
      img.alt=f.name
      img.onerror=failure
      img.src=blob
      out.replaceChildren(img)
    }else{
      out.replaceChildren(element('pre',new TextDecoder('utf-8',{fatal:true}).decode(data)))
    }
    zoom(100)
    $('zoom').hidden=false
  }catch{failure()}
}
let scale=100
function zoom(value){
  scale=Math.max(50,Math.min(300,value))
  const item=$('content').firstElementChild
  if(item.tagName==="IMG"){
    item.style.maxWidth=scale+"%"
    item.style.maxHeight=scale*0.6+"dvh"
    item.style.width=scale===100?"auto":scale+"%"
  }
  else item.style.fontSize=scale+'%'
  $('fit').textContent=scale===100?'Ajuster':scale+' % · Ajuster'
  $('zoom-out').disabled=scale===50
  $('zoom-in').disabled=scale===300
}
$('zoom-in').onclick=()=>zoom(scale+25)
$('zoom-out').onclick=()=>zoom(scale-25)
$('fit').onclick=()=>zoom(100)
function setupMedia(media,file,signal){
  $('mini').hidden=$('controls').hidden=false
  signal.addEventListener('abort',systemPlayback(media,closeViewer),{once:true})
  $('route').hidden=!canRoute(media)
  $('route').onclick=async()=>{
    if(!await routeMedia(media)&&!signal.aborted)$('route').textContent='Diffusion indisponible'
  }
  $('route').textContent='Diffuser'
  const listen=(name,action)=>media.addEventListener(name,action,{signal})
  $('play').textContent='Lire'
  $('play').onclick=()=>{
    if(!media.paused)return media.pause()
    media.play().catch(error=>{if(!signal.aborted && error.name!=='AbortError')$('play').textContent='Réessayer'})
  }
  listen('play',()=>{$('play').textContent='Pause'})
  listen('pause',()=>{$('play').textContent='Lire'})
  listen('loadedmetadata',()=>{
    const saved=positions.get(file.id)
    if(saved && saved<media.duration-1)media.currentTime=saved
  })
  listen('timeupdate',()=>{if(media.currentTime>0&&!media.ended)positions.set(file.id,media.currentTime)})
  listen('ended',()=>positions.delete(file.id))
  $('speed').value='1'
  $('speed').onchange=()=>{media.defaultPlaybackRate=media.playbackRate=Number($('speed').value)}
  listen('ratechange',()=>{$('speed').value=String(media.playbackRate)})
  $('fullscreen').hidden=file.kind!=='video'||!document.fullscreenEnabled||!media.requestFullscreen
  $('fullscreen').onclick=()=>media.requestFullscreen().catch(()=>{$('fullscreen').hidden=true})
}
dialog.addEventListener('keydown',event=>{
  if(event.ctrlKey||event.altKey||event.metaKey||event.target.matches('input,select,textarea'))return
  const key=event.key.toLowerCase()
  if(!$('controls').hidden && (key==='j'||key==='l')){
    const media=$('content').querySelector('audio,video')
    if(media && Number.isFinite(media.duration)){
      event.preventDefault()
      media.currentTime=Math.max(0,Math.min(media.duration,media.currentTime+(key==='j'?-10:10)))
    }
    return
  }
  const action=$('controls').hidden?{'+':'zoom-in','-':'zoom-out','0':'fit'}[key]:key==='k'?'play':null
  if(action&&!$(action).closest('[hidden]')){
    event.preventDefault()
    if(!event.repeat||key!=='k')$(action).click()
  }
})
function appearance(theme){
  document.documentElement.dataset.theme=theme
  for(const name of ['light','dark']) $('theme-'+name).setAttribute('aria-pressed',String(theme===name))
}
async function preference(theme){
  const buttons=[$('theme-dark'),$('theme-light')]
  buttons.forEach(button=>button.disabled=true)
  $('theme-status').textContent=''
  try{
    if(theme) appearance(theme)
    if(!token) return
    const response=theme ? await request('/theme/'+theme,undefined,'POST') : await request('/theme')
    const saved=await response.text()
    if(!['light','dark'].includes(saved))throw Error()
    if(token)appearance(saved)
  }catch{if(token) $('theme-status').textContent='Préférence de thème indisponible.'}
  finally{buttons.forEach(button=>button.disabled=false)}
}
for(const theme of ['light','dark']) $('theme-'+theme).onclick=()=>preference(theme)
// Détecter la fermeture du serveur même quand le média a déjà été mis en tampon.
let checking=false, unavailable=0
async function checkSession(){
  if(!token||checking)return
  checking=true
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),8000)
  try{
    const seconds=Number((await (await request('/ping',controller.signal)).text()).trim())
    if(!token)return
    if(!Number.isInteger(seconds)||seconds<0||seconds>600)throw Error()
    deadline=Math.min(deadline,Date.now()+seconds*1000)
    tick()
    unavailable=0
  }catch{
    if(token && ++unavailable>=2)end()
  }finally{clearTimeout(timeout);checking=false}
}
const heartbeat=setInterval(checkSession,15000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void checkSession()})
tick()
if(token){void checkSession();preference();refresh()}
else appearance('light')

function trackControls(media,file,controller){
  const original=media.src, large=file.size>256*1024**2
  const get=async path=>(await request(path,controller.signal)).arrayBuffer()
  const streams=Array.isArray(file.metadata?.FFprobe?.streams)?file.metadata.FFprobe.streams:[]
  const alive=()=>active===controller
  const status=element('p','')
  status.setAttribute('role','status')
  const box=$('tracks')
  function select(kind,label,initial,value){
    const wrapper=element('label',label)
    const control=element('select','')
    control.id=kind+'-track'
    control.add(new Option(initial,value))
    for(const s of streams){
      if(s.codec_type!==kind||!Number.isInteger(s.index))continue
      const code=s.tags?.language
      let language=code
      if(code&&code!=='und'){
        try{language=new Intl.DisplayNames(['fr'],{type:'language'}).of(code)}catch{}
      }
      control.add(new Option(['Piste '+s.index,language&&code!=='und'?language:'Langue inconnue',s.tags?.title].filter(Boolean).join(' · '),String(s.index)))
    }
    wrapper.append(control)
    box.append(wrapper)
    return control
  }
  const audio=select('audio','Audio','Source originale','original')
  const subtitles=file.kind==='video'?select('subtitle','Sous-titres','Désactivés','off'):null
  if(subtitles)for(const e of entries)if(/\.(vtt|srt)$/i.test(e.name))subtitles.add(new Option(e.name,'external:'+e.id))
  audio.disabled=audio.options.length===1
  if(subtitles)subtitles.disabled=subtitles.options.length===1
  if(!streams.length)status.textContent='Pour identifier les pistes intégrées, analysez ce fichier dans GUUU puis actualisez.'
  box.append(status)
  let caption,captionURL,source,stop,windowStart,loading=false
  const apply=()=>{
    for(const text of media.textTracks){
      const mode=text===caption?.track?'showing':'disabled'
      if(text.mode!==mode)text.mode=mode
    }
  }
  function disable(){
    if(caption){
      caption.onerror=caption.onload=null
      caption.remove()
    }
    if(captionURL) URL.revokeObjectURL(captionURL)
    caption=captionURL=windowStart=undefined
    apply()
  }
  media.textTracks.onaddtrack=apply
  media.textTracks.onchange=apply
  async function captions(){
    const value=subtitles.value
    disable()
    status.textContent=''
    if(value==='off')return
    const external=value.startsWith('external:')
    const start=Math.floor(media.currentTime)
    status.textContent='Préparation des sous-titres…'
    const url=external?'/external/'+value.slice(9):large?'/window/subtitle/'+file.id+'/'+value+'/'+start:'/subtitle/'+file.id+'/'+value
    subtitles.disabled=loading=true
    try{
      const data=await get(url)
      if(!alive())return
      status.textContent=''
      if(large&&!external){
        if(media.currentTime<start || media.currentTime>=start+118){
          queueMicrotask(()=>{if(alive()&&subtitles.value===value)void captions()})
          return
        }
        windowStart=start
      }
      captionURL=URL.createObjectURL(new Blob([data],{type:'text/vtt;charset=utf-8'}))
      caption=document.createElement('track')
      caption.kind='subtitles'
      caption.srclang='und'
      caption.label=subtitles.selectedOptions[0].text
      caption.default=true
      caption.src=captionURL
      caption.onload=apply
      caption.onerror=()=>{disable();subtitles.value='off';status.textContent='Sous-titres non décodables.'}
      media.append(caption)
      apply()
    }catch{if(alive()){subtitles.value='off';status.textContent='Piste de sous-titres indisponible.'}}
    finally{subtitles.disabled=loading=false}
  }
  if(subtitles){
    subtitles.onchange=captions
    media.ontimeupdate=media.onseeked=()=>{
      if(!loading && windowStart!==undefined && (media.currentTime<windowStart||media.currentTime>=windowStart+118))void captions()
    }
  }
  function swap(url){
    const time=media.currentTime,playing=!media.paused
    const previous=source
    source=url
    media.onloadedmetadata=()=>{
      media.onloadedmetadata=null
      media.currentTime=time
      apply()
      if(playing)media.play().catch(()=>{status.textContent='Reprenez la lecture.'})
    }
    media.src=url||original
    if(previous)URL.revokeObjectURL(previous)
  }
  media.onerror=()=>{
    if(!alive())return
    status.textContent='Format non décodable. Essayez une autre piste.'
    if(source){chosen=audio.value='original';swap()}
    else{stop?.();stop=undefined;void checkSession()}
  }
  let chosen='original'
  audio.onchange=async()=>{
    stop?.()
    stop=undefined
    const value=audio.value
    status.textContent=''
    if(value==='original'){if(source)swap();chosen=value;return}
    if(large){
      status.textContent='Préparation de la piste…'
      stop=attachWindow(media,async start=>{
        const bytes=await get('/window/audio/'+file.id+'/'+value+'/'+start)
        if(alive() && audio.value===value)status.textContent=''
        return bytes
      },message=>{
        if(!alive())return
        stop?.()
        status.textContent=message
        audio.value='original'
      })
      return
    }
    status.textContent='Préparation de la piste…'
    audio.disabled=true
    try{
      const bytes=await get('/audio/'+file.id+'/'+value)
      if(!alive())return
      const type=file.kind==='audio'?'audio/ogg':new Uint8Array(bytes)[0]===0x1a?'video/webm':file.ext==='ogv'?'video/ogg':'video/mp4'
      swap(URL.createObjectURL(new Blob([bytes],{type})))
      chosen=value
      status.textContent=''
    }catch{if(alive()){audio.value=chosen;status.textContent='Piste audio indisponible.'}}
    finally{audio.disabled=false}
  }
  return ()=>{
    stop?.()
    media.onloadedmetadata=media.onseeked=media.ontimeupdate=null
    media.textTracks.onaddtrack=media.textTracks.onchange=null
    disable()
    if(source)URL.revokeObjectURL(source)
  }
}
