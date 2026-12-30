import * as pdfjs from 'pdfjs-dist/build/pdf.mjs'
import * as pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs'
import {jsPDF} from 'jspdf'
import {drawShape,pdfPoint} from './pdf-drawing.js'
import {savePdfNotes,openPdfNotes,validatePdfNotes} from '../../portable/documents/pdf-annotations.js'

// Keep parsing inside the opaque, network-disabled frame. No worker URL.
globalThis.pdfjsWorker = pdfWorker

export function mountPdf(root,teamOrigin=null) {
  let closed=false
  const downloads=new Set()
  function guard(){
    if(closed) throw new DOMException('PDF verrouillé','AbortError')
  }
  function download(data,name,type='application/pdf'){
    guard()
    const link=document.createElement('a')
    const url=URL.createObjectURL(new Blob([data],{type}))
    downloads.add(url)
    link.href=url
    link.download=name
    link.click()
    setTimeout(()=>{if(downloads.delete(url)) URL.revokeObjectURL(url)},30000)
  }
  const element = (tag,id,text,parent=root) => {
    const node = document.createElement(tag)
    if (id) node.id = 'pdf-' + id
    if (text) node.textContent = text
    parent.append(node)
    return node
  }
  element('h2',null,'Annoter un PDF')
  element('p',null,'8 Mio et 20 pages maximum. 100 annotations maximum. Chaque commentaire est limité à 120 caractères. L’original et la copie exportée sont en clair. La copie convertit les pages en images JPEG sans texte sélectionnable, formulaires actifs ni signatures valides. Ce procédé ne permet pas de masquer définitivement des données.')
  const bar = element('div')
  bar.className = 'toolbar'
  function field(title,id,tag='input') {
    const label = element('label',null,title+' ',bar)
    return element(tag,id,null,label)
  }
  const file = field('Original','file')
  file.type = 'file'
  file.accept = 'application/pdf,.pdf'
  const page = field('Page','page')
  page.type = 'number'
  page.min = page.value = '1'
  const count = element('span',null,'',bar)
  const zoom = field('Zoom','zoom','select')
  for (const scale of [1,1.5,2]) zoom.add(new Option(scale*100+' %',String(scale)))
  const rotate = element('button','rotate','Tourner de 90°',bar)
  const tool=field('Outil','tool','select')
  tool.add(new Option('Commentaire','note'))
  tool.add(new Option('Surlignage rectangulaire','highlight'))
  tool.add(new Option('Tracé libre','ink'))
  const undo=element('button','undo','Annuler le dernier ajout',bar)
  const comment = field('Commentaire','comment')
  comment.maxLength = 120
  comment.placeholder = 'Saisir puis cliquer sur la page'
  const original = element('button','original','Télécharger l’original',bar)
  const copy = element('button','export','Exporter la copie annotée',bar)
  const tools=element('fieldset','storage')
  element('legend',null,'Conserver les annotations',tools)
  element('p',null,'Le fichier .guuu chiffré ne contient pas le PDF. Pour retrouver vos annotations, ouvrez le même PDF original puis chargez le fichier avec le même mot de passe. Aucun mot de passe oublié ne peut être récupéré.',tools)
  const secretLabel=element('label',null,'Mot de passe distinct · 12 caractères minimum',tools)
  const password=element('input','password',null,secretLabel)
  password.type='password'
  password.autocomplete='off'
  password.minLength=12
  password.maxLength=4096
  const save=element('button','save','Sauvegarder les annotations chiffrées',tools)
  const archiveLabel=element('label',null,'Annotations .guuu · 128 Kio maximum',tools)
  const archive=element('input','archive',null,archiveLabel)
  archive.type='file'
  archive.accept='.guuu'
  const restore=element('button','restore','Restaurer les annotations',tools)
  element('p',null,'Verrouiller efface immédiatement la session et les saisies. Vérifiez votre sauvegarde avant de verrouiller ou de quitter.',tools)
  const lock=element('button','lock','Verrouiller et effacer la session',tools)
  const shared=teamOrigin ? element('p','team-status','Ouvrez votre exemplaire du PDF. Seuls son empreinte, ses dimensions et les annotations sont partagés.') : null
  if(shared){
    shared.setAttribute('role','status')
    undo.hidden=archiveLabel.hidden=restore.hidden=true
    element('p',null,'Les ajouts partagés ne peuvent pas être annulés. Le fichier .guuu reste une sauvegarde pour le studio individuel.',tools)
  }
  const status = element('p','status','Choisissez un PDF.')
  status.setAttribute('role','status')
  element('p','instructions','Glissez sur la page pour surligner ou dessiner. Relâchez pour valider, Échap pour abandonner. Pour défiler au doigt, choisissez Commentaire. Limites de 512 points par tracé et 1 200 points au total.')
  const list = element('ol','list')
  const scroller = element('div')
  scroller.className = 'pdf-view'
  const canvas = element('canvas','canvas',null,scroller)
  canvas.hidden = true
  canvas.setAttribute('aria-label','Page PDF à annoter')
  let doc, loadingTask, bytes, hash, view, busy = false, angle = 0
  const notes = [], pages = []
  let stroke,restoredCount=0
  canvas.tabIndex=0
  canvas.setAttribute('aria-describedby','pdf-instructions')
  let writable=!teamOrigin,pending=null,queued=null,signature=''
  function send(message){
    window.parent.postMessage(message,teamOrigin)
  }
  function applyState(){
    if(!queued || closed || stroke || busy) return
    const state=queued
    queued=null
    const next=JSON.stringify([state.notes,state.authors])
    if(next===signature) return
    signature=next
    notes.splice(0,notes.length,...state.notes)
    list.replaceChildren()
    notes.forEach((note,i)=>listNote(note,state.authors[i]))
    if(view) void run(show)
    else controls()
  }
  function receive(event){
    if(closed || !hash || event.origin!==teamOrigin || event.source!==window.parent) return
    const state=event.data
    if(state?.kind==='pdf-error'){
      pending=null
      shared.textContent=typeof state.message==='string' ? state.message.slice(0,500) : 'Partage refusé.'
      controls()
      return
    }
    if(state?.kind!=='pdf-state' || state.hash!==hash) return
    try{
      validatePdfNotes(state)
      if(JSON.stringify(state.pages)!==JSON.stringify(pages) ||
        typeof state.writable!=='boolean' || !Array.isArray(state.authors) ||
        state.authors.length!==state.notes.length ||
        !Array.from(state.authors).every(author=>typeof author==='string' && author.length<=256)) throw Error()
    }catch{
      shared.textContent='État partagé refusé. Vérifiez le PDF et les annotations.'
      return
    }
    if(pending && state.ack===true){
      if(pending.text && comment.value.trim()===pending.text) comment.value=''
      pending=null
    }
    writable=state.writable
    if(!writable){
      cancelStroke()
      canvas.classList.remove('drawing')
      tool.value='note'
    }
    shared.textContent=!writable ? 'Équipe · lecture seule' :
      pending ? 'En attente de confirmation…' : 'Équipe · annotations synchronisées'
    queued=state
    controls()
    applyState()
  }
  if(teamOrigin) window.addEventListener('message',receive)
  function keydown(event){
    if(event.key==='Escape' && stroke){
      event.preventDefault()
      cancelStroke()
    }
  }
  window.addEventListener('keydown',keydown)
  window.addEventListener('blur',cancelStroke)
  function close(){
    if(closed) return
    cancelStroke()
    window.removeEventListener('keydown',keydown)
    window.removeEventListener('blur',cancelStroke)
    closed=true
    window.removeEventListener('message',receive)
    if(teamOrigin && hash) send({kind:'pdf-close'})
    pending=queued=null
    signature=''
    window.removeEventListener('pagehide',close)
    for(const url of downloads) URL.revokeObjectURL(url)
    downloads.clear()
    password.value=comment.value=archive.value=file.value=''
    bytes?.fill(0)
    notes.length=pages.length=0
    canvas.width=canvas.height=0
    list.replaceChildren()
    loadingTask?.destroy().catch(()=>{})
    doc=hash=bytes=view=loadingTask=null
    root.replaceChildren()
    mountPdf(root,teamOrigin)
    root.querySelector('#pdf-status').textContent='PDF verrouillé. Session effacée.'
  }
  lock.onclick=close
  window.addEventListener('pagehide',close)

  function controls() {
    if(closed) return
    undo.disabled=!!teamOrigin || busy || notes.length<=restoredCount
    tool.disabled=busy || !doc || !writable || !!pending
    file.disabled = busy || !!(teamOrigin && doc)
    save.disabled = busy || !!pending || !notes.length
    original.disabled = busy || !bytes
    for (const node of [page,zoom,rotate,copy,password]) node.disabled = busy || !doc
    if(pending) copy.disabled=true
    comment.disabled=tool.disabled
    archive.disabled=restore.disabled=!!teamOrigin || busy || !doc
  }
  controls()
  async function run(work) {
    if (busy || closed) return
    cancelStroke()
    busy = true
    controls()
    status.textContent = 'Traitement en cours…'
    try {
      await work()
    } catch {
      status.textContent = 'Opération impossible. Vérifiez le format, les dimensions et la protection du PDF.'
    } finally {
      busy = false
      controls()
      applyState()
    }
  }

  function drawNote(target,viewport,note) {
    if(note.type) return drawShape(target,viewport,note)
    const ctx = target.getContext('2d')
    const [x,y] = viewport.convertToViewportPoint(note.x,note.y)
    const scale = viewport.scale
    ctx.save()
    ctx.scale(scale,scale)
    ctx.font = '12px sans-serif'
    const width = Math.min(220,target.width/scale)
    const lines = ['']
    for (const letter of note.text) {
      if (ctx.measureText(lines.at(-1)+letter).width > width-12) lines.push('')
      lines[lines.length-1] += letter
    }
    const height = 12 + lines.length*15
    const left = Math.max(0,Math.min(x/scale+8,target.width/scale-width))
    const top = Math.max(0,Math.min(y/scale+8,target.height/scale-height))
    ctx.fillStyle = '#fff1a6'
    ctx.fillRect(left,top,width,height)
    ctx.fillStyle = '#362600'
    lines.forEach((line,i) => ctx.fillText(line,left+6,top+16+i*15))
    ctx.fillStyle = '#b24011'
    ctx.beginPath()
    ctx.arc(x/scale,y/scale,4,0,2*Math.PI)
    ctx.fill()
    ctx.restore()
  }

  async function render(target,n,scale,rotation) {
    guard()
    const source = await doc.getPage(n)
    guard()
    try {
      const viewport = source.getViewport({scale,rotation:(source.rotate+rotation)%360})
      const {width,height} = viewport
      if (!(width >= 1 && height >= 1 && width <= 8192 && height <= 8192 &&
            width*height <= 8000000)) throw Error()
      target.width = Math.ceil(width)
      target.height = Math.ceil(height)
      await source.render({canvasContext:target.getContext('2d'),viewport,
        annotationMode:pdfjs.AnnotationMode.DISABLE}).promise
      guard()
      for (const note of notes)
        if (note.hash === hash && note.page === n) drawNote(target,viewport,note)
      return viewport
    } finally {
      source.cleanup()
    }
  }

  async function show() {
    canvas.hidden = true
    view = null
    const n = page.valueAsNumber
    if (!Number.isInteger(n) || n < 1 || n > doc.numPages) throw Error()
    const viewport=await render(canvas,n,Number(zoom.value),angle)
    guard()
    view={n,viewport}
    canvas.hidden = false
    status.textContent = 'Page ' + n + ' sur ' + doc.numPages + ' · ' + angle + '°'
  }
  file.onchange = () => {
    const input = file.files[0]
    file.value = ''
    if (!input || (teamOrigin && doc)) return
    if(notes.length || comment.value){
      status.textContent='Remplacement refusé. Sauvegardez les annotations puis verrouillez avant de changer de PDF.'
      return
    }
    password.value=archive.value=''
    run(async () => {
      if (!input.size || input.size > 8*1024*1024) throw Error()
      const data = new Uint8Array(await input.arrayBuffer())
      const digest = await crypto.subtle.digest('SHA-256',data)
      guard()
      const task = pdfjs.getDocument({data:data.slice(),isEvalSupported:false,
        enableXfa:false,disableAutoFetch:true,disableRange:true,disableStream:true,
        disableFontFace:true,useSystemFonts:false,useWorkerFetch:false,useWasm:false,
        maxImageSize:8000000,canvasMaxAreaInBytes:32000000,stopAtErrors:true,
        verbosity:pdfjs.VerbosityLevel.ERRORS})
      let next
      const bounds=[]
      try {
        next = await task.promise
        if (!next.numPages || next.numPages > 20) throw Error()
        for(let n=1;n<=next.numPages;n++){
          guard()
          const source=await next.getPage(n)
          const [x0,y0,x1,y1]=source.view
          if(![x0,y0,x1,y1].every(Number.isFinite) || x0>=x1 || y0>=y1) throw Error()
          bounds.push([x0,y0,x1,y1])
        }
        guard()
        await loadingTask?.destroy()
        guard()
      } catch (error) {
        await task.destroy()
        throw error
      }
      pages.splice(0,pages.length,...bounds)
      bytes?.fill(0)
      loadingTask = task
      doc = next
      bytes = data
      hash = Array.from(new Uint8Array(digest),b => b.toString(16).padStart(2,'0')).join('')
      notes.length = 0
      list.replaceChildren()
      comment.value = ''
      angle = 0
      page.max = String(doc.numPages)
      count.textContent = '/ ' + doc.numPages
      page.value = zoom.value = '1'
      await show()
      guard()
      if(teamOrigin){
        shared.textContent='Vérification du PDF auprès de l’équipe…'
        send({kind:'pdf-open',hash,pages})
      }
    })
  }
  page.onchange = zoom.onchange = () => run(show)
  rotate.onclick = () => run(async () => {
    angle = (angle+90)%360
    await show()
  })
  function listNote(note,author){
    const text=note.type==='highlight' ? 'Surlignage rectangulaire' :
      note.type==='ink' ? 'Tracé libre · '+note.points.length+' points' : note.text
    element('li',null,'Page '+note.page+' · '+(author ? author+' · ' : '')+text,list)
  }
  function add(note){
    if(!writable || pending || closed || busy) return false
    try{
      validatePdfNotes({hash,pages,notes:[...notes,note]})
    }catch{
      status.textContent='Ajout refusé. Vérifiez les dimensions, le nombre de points et la limite de 100 annotations.'
      return false
    }
    if(teamOrigin){
      pending=note
      shared.textContent='En attente de confirmation…'
      controls()
      send({kind:'pdf-add',note})
      return false
    }
    drawNote(canvas,view.viewport,note)
    notes.push(note)
    listNote(note)
    controls()
    return true
  }
  undo.onclick=()=>run(async()=>{
    if(teamOrigin || notes.length<=restoredCount) return
    const removed=notes.pop()
    list.lastElementChild.remove()
    page.value=String(removed.page)
    await show()
    status.textContent='Dernier ajout annulé · page '+removed.page
  })
  tool.onchange=()=>{
    cancelStroke()
    canvas.classList.toggle('drawing',tool.value!=='note')
    status.textContent=tool.value==='note' ? 'Saisissez un commentaire puis cliquez sur la page.' :
      'Glissez sur la page. Échap annule le geste.'
  }
  function restoreSurface(){
    const ctx=canvas.getContext('2d')
    ctx.clearRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(stroke.base,0,0)
  }
  function releaseStroke(){
    const {pointer,base}=stroke
    stroke=null
    if(queued) queueMicrotask(applyState)
    if(canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer)
    base.width=base.height=0
  }
  function cancelStroke(){
    if(!stroke) return
    restoreSurface()
    releaseStroke()
    status.textContent='Geste annulé.'
  }
  canvas.onpointerdown=event=>{
    if(!writable || pending || closed || busy || !view || stroke || tool.value==='note' || !event.isPrimary || event.button!==0) return
    if(notes.length>=100){
      status.textContent='Limite de 100 annotations.'
      return
    }
    event.preventDefault()
    canvas.focus({preventScroll:true})
    const start=pdfPoint(canvas,view.viewport,pages[view.n-1],event)
    const base=document.createElement('canvas')
    base.width=canvas.width
    base.height=canvas.height
    base.getContext('2d').drawImage(canvas,0,0)
    canvas.setPointerCapture(event.pointerId)
    stroke={pointer:event.pointerId,base,start,points:[start],type:tool.value}
  }
  function updateStroke(event,finish){
    if(!stroke || stroke.pointer!==event.pointerId) return
    const {start,points,type}=stroke
    const [x,y]=pdfPoint(canvas,view.viewport,pages[view.n-1],event)
    restoreSurface()
    const note={hash,page:view.n,type}
    let valid
    if(type==='highlight'){
      note.x=Math.min(start[0],x)
      note.y=Math.min(start[1],y)
      note.x2=Math.max(start[0],x)
      note.y2=Math.max(start[1],y)
      valid=note.x<note.x2 && note.y<note.y2
    }else{
      const last=points.at(-1)
      if(last[0]!==x || last[1]!==y) points.push([x,y])
      if(points.length>512){
        releaseStroke()
        status.textContent='Tracé annulé. Limite de 512 points par tracé.'
        return
      }
      note.points=points
      valid=points.length>=2
    }
    if(!finish){
      if(valid) drawShape(canvas,view.viewport,note)
      return
    }
    releaseStroke()
    if(!valid) status.textContent='Glissez sur la page pour créer une annotation.'
    else if(add(note)) status.textContent=(type==='ink'?'Tracé':'Surlignage')+' ajouté à la page '+note.page+'.'
  }
  canvas.onpointermove=event=>updateStroke(event,false)
  canvas.onpointerup=event=>updateStroke(event,true)
  canvas.onpointercancel=canvas.onlostpointercapture=event=>{
    if(stroke?.pointer===event.pointerId) cancelStroke()
  }
  canvas.onclick = event => {
    if (!writable || pending || busy || !view || tool.value!=='note') return
    const text = comment.value.trim()
    if (!text || notes.length >= 100) {
      status.textContent = text ? 'Limite de 100 annotations.' : 'Saisissez un commentaire avant de cliquer.'
      return
    }
    if(text.length>120 || !text.isWellFormed() || /[\x00-\x1f\x7f]/.test(text)){
      status.textContent='Commentaire invalide. Utilisez au maximum 120 caractères sans caractères de contrôle.'
      return
    }
    const [x,y]=pdfPoint(canvas,view.viewport,pages[view.n-1],event)
    const note = {hash,page:view.n,x,y,text}
    if(!add(note)) return
    comment.value = ''
    status.textContent = 'Commentaire ajouté à la page '+note.page+'.'
  }
  save.onclick=()=>run(async()=>{
    const secret=password.value
    password.value=''
    if(comment.value){
      status.textContent='Placez le commentaire en attente sur la page avant la sauvegarde.'
      return
    }
    let data
    try{
      data=await savePdfNotes({hash,pages,notes},secret)
      download(data,'annotations.guuu','application/octet-stream')
      status.textContent='Sauvegarde chiffrée demandée. Vérifiez le téléchargement et conservez le PDF original.'
    }catch{
      status.textContent='Sauvegarde impossible. Vérifiez les annotations et le mot de passe de 12 caractères minimum.'
    }finally{data?.fill(0)}
  })
  restore.onclick=()=>run(async()=>{
    if(teamOrigin) return
    const secret=password.value, source=archive.files[0]
    password.value=archive.value=''
    if(notes.length || comment.value){
      status.textContent='Restauration refusée. Les annotations actuelles et les saisies sont conservées.'
      return
    }
    let data,restored
    try{
      if(!source || !source.size || source.size>128*1024 || !/\.guuu$/i.test(source.name)) throw Error()
      data=new Uint8Array(await source.arrayBuffer())
      guard()
      restored=await openPdfNotes(data,secret,{hash,pages})
      guard()
    }catch{
      status.textContent='Restauration refusée. Vérifiez le PDF original, le fichier chiffré et le mot de passe.'
      return
    }finally{data?.fill(0)}
    notes.push(...restored)
    restoredCount=notes.length
    for(const note of restored) listNote(note)
    page.value=String(restored[0]?.page ?? 1)
    zoom.value='1'
    await show()
    status.textContent='Annotations restaurées · '+notes.length+' · Page '+page.value
  })
  original.onclick = () => download(bytes,'original.pdf')
  copy.onclick = () => run(async () => {
    const target = document.createElement('canvas')
    let output, total = 0
    try {
      for (let n=1;n<=doc.numPages;n++) {
        status.textContent = 'Export de la page '+n+' sur '+doc.numPages
        const viewport = await render(target,n,1.5,0)
        const width = viewport.width/1.5, height = viewport.height/1.5
        const orientation = width > height ? 'landscape' : 'portrait'
        const format = [width,height]
        if (!output) output = new jsPDF({unit:'pt',format,orientation})
        else output.addPage(format,orientation)
        const jpeg = await new Promise(resolve => target.toBlob(resolve,'image/jpeg',0.9))
        total += jpeg.size
        if (total > 32*1024*1024) throw Error()
        output.addImage(new Uint8Array(await jpeg.arrayBuffer()),'JPEG',0,0,width,height,'page'+n)
      }
      download(output.output('arraybuffer'),'copie-annotee.pdf')
      status.textContent = 'Copie annotée exportée.'
    } finally {
      target.width = target.height = 0
    }
  })
}
