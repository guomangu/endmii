import {attachWindow} from './windows.js'
let token = location.hash.slice(1)
history.replaceState(null, '', location.pathname)
const $ = id => document.getElementById(id)
const deadline = Date.now() + 600000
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
  filters.length=0
  $('criteria').replaceChildren()
  $('metadata-key').value=$('metadata-value').value=''
}
$('metadata-reset').onclick=()=>{resetRules();render()}
$('metadata-add').onclick=()=>{
  const key=$('metadata-key'),value=$('metadata-value')
  if(!key.value.trim()&&!value.value.trim())return
  filters.push([key.value.trim(),value.value.trim()])
  $('criteria').append(element('span',[key.value,value.value].filter(Boolean).join(' · ')))
  key.value=value.value=''
  render()
}
function render() {
  const query = fold($('search').value.trim())
  const files = entries.filter(f => (category==='Tous'||f.label===category) && fold(f.name).includes(query) && matches(f))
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
$('sort').onclick=()=>{direction*=-1;$('sort').textContent=direction===1?'A → Z':'Z → A';render()}
let cleanupTracks
function clearPreview(){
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
  current=null
  $('fields').replaceChildren()
  $('title').textContent=''
  if(dialog.open) dialog.close()
}
function end(){
  token=''
  clearInterval(timer)
  libraryRequest?.abort()
  closeViewer()
  entries=[]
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
$('end').onclick=end
$('close').onclick=closeViewer
dialog.oncancel=e=>{e.preventDefault();closeViewer()}
window.addEventListener('pagehide',end)
document.addEventListener('visibilitychange',()=>{if(token) tick()})
async function request(path,signal,method="GET"){
  if(!valid(token)||Date.now()>=deadline){end();throw Error()}
  const response=await fetch(path,{method,headers:{Authorization:'Bearer '+token},cache:'no-store',credentials:'omit',redirect:'error',signal})
  if(response.status===403) end()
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
function openFile(file){
  current=file
  showFields(file)
  $('title').textContent=file.name
  dialog.showModal()
  show(file.ext==='pdf'?1:0)
}
$('previous').onclick=()=>show(page-1)
$('next').onclick=()=>show(page+1)
async function show(number){
  clearPreview()
  const controller=active=new AbortController()
  const f=current, out=$('content')
  const failure=()=>{if(active===controller) out.textContent='Lecture impossible. Vérifiez le format et la connexion à GUUU.'}
  const stream=f.kind==='video'||f.kind==='audio'
  const limit=['txt','md','csv','log','json'].includes(f.ext)?2:16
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
  }catch{failure()}
}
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
    appearance((await response.text())==='dark'?'dark':'light')
  }catch{if(token) $('theme-status').textContent='Préférence de thème indisponible.'}
  finally{buttons.forEach(button=>button.disabled=false)}
}
for(const theme of ['light','dark']) $('theme-'+theme).onclick=()=>preference(theme)
tick()
if(token){preference();refresh()}

function trackControls(media,file,controller){
  const original=media.src, large=file.size>256*1024**2
  const get=async path=>(await request(path,controller.signal)).arrayBuffer()
  const streams=file.metadata?.FFprobe?.streams||[]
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
  box.append(status)
  let caption,captionURL,source,stop,windowStart,loading=false
  const apply=()=>{
    for(const text of media.textTracks){
      const mode=text===caption?.track?'showing':'disabled'
      if(text.mode!==mode)text.mode=mode
    }
  }
  function disable(){
    caption?.remove()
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
    const url=external?'/external/'+value.slice(9):large?'/window/subtitle/'+file.id+'/'+value+'/'+start:'/subtitle/'+file.id+'/'+value
    subtitles.disabled=loading=true
    try{
      const data=await get(url)
      if(!alive())return
      if(large&&!external)windowStart=start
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
    if(source){audio.value='original';swap()}
  }
  let chosen='original'
  audio.onchange=async()=>{
    stop?.()
    stop=undefined
    const value=audio.value
    status.textContent=''
    if(value==='original'){if(source)swap();chosen=value;return}
    if(large){
      stop=attachWindow(media,start=>get('/window/audio/'+file.id+'/'+value+'/'+start),message=>{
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
