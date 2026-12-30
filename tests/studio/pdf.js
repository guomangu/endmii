import * as pdfjs from 'pdfjs-dist/build/pdf.mjs'
import * as pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs'
import {jsPDF} from 'jspdf'

// Keep parsing inside the opaque, network-disabled frame. No worker URL.
globalThis.pdfjsWorker = pdfWorker

function download(bytes,name) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}))
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url),30000)
}

export function mountPdf(root) {
  const element = (tag,id,text,parent=root) => {
    const node = document.createElement(tag)
    if (id) node.id = 'pdf-' + id
    if (text) node.textContent = text
    parent.append(node)
    return node
  }
  element('h2',null,'Annoter un PDF')
  element('p',null,'8 Mio et 20 pages maximum. Commentaires temporaires, effacés au prochain import. La copie convertit les pages en images JPEG sans texte sélectionnable, formulaires actifs ni signatures valides. Ce procédé ne permet pas de masquer définitivement des données.')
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
  const comment = field('Commentaire','comment')
  comment.maxLength = 120
  comment.placeholder = 'Saisir puis cliquer sur la page'
  const original = element('button','original','Télécharger l’original',bar)
  const copy = element('button','export','Exporter la copie annotée',bar)
  const status = element('p','status','Choisissez un PDF.')
  status.setAttribute('role','status')
  const list = element('ol','list')
  const scroller = element('div')
  scroller.className = 'pdf-view'
  const canvas = element('canvas','canvas',null,scroller)
  canvas.hidden = true
  canvas.setAttribute('aria-label','Page PDF à annoter')
  let doc, loadingTask, bytes, hash, view, busy = false, angle = 0
  const notes = []

  function controls() {
    file.disabled = busy
    original.disabled = busy || !bytes
    for (const node of [page,zoom,rotate,copy,comment]) node.disabled = busy || !doc
  }
  controls()
  async function run(work) {
    if (busy) return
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
    }
  }

  function drawNote(target,viewport,note) {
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
    const source = await doc.getPage(n)
    try {
      const viewport = source.getViewport({scale,rotation:(source.rotate+rotation)%360})
      const {width,height} = viewport
      if (!(width >= 1 && height >= 1 && width <= 8192 && height <= 8192 &&
            width*height <= 8000000)) throw Error()
      target.width = Math.ceil(width)
      target.height = Math.ceil(height)
      await source.render({canvasContext:target.getContext('2d'),viewport,
        annotationMode:pdfjs.AnnotationMode.DISABLE}).promise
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
    view = {n,viewport:await render(canvas,n,Number(zoom.value),angle)}
    canvas.hidden = false
    status.textContent = 'Page ' + n + ' sur ' + doc.numPages + ' · ' + angle + '°'
  }
  file.onchange = () => {
    const input = file.files[0]
    file.value = ''
    if (!input) return
    run(async () => {
      if (!input.size || input.size > 8*1024*1024) throw Error()
      const data = new Uint8Array(await input.arrayBuffer())
      const digest = await crypto.subtle.digest('SHA-256',data)
      const task = pdfjs.getDocument({data:data.slice(),isEvalSupported:false,
        enableXfa:false,disableAutoFetch:true,disableRange:true,disableStream:true,
        disableFontFace:true,useSystemFonts:false,useWorkerFetch:false,useWasm:false,
        maxImageSize:8000000,canvasMaxAreaInBytes:32000000,stopAtErrors:true,
        verbosity:pdfjs.VerbosityLevel.ERRORS})
      let next
      try {
        next = await task.promise
        if (!next.numPages || next.numPages > 20) throw Error()
      } catch (error) {
        await task.destroy()
        throw error
      }
      await loadingTask?.destroy()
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
    })
  }
  page.onchange = zoom.onchange = () => run(show)
  rotate.onclick = () => run(async () => {
    angle = (angle+90)%360
    await show()
  })
  canvas.onclick = event => {
    if (busy || !view) return
    const text = comment.value.trim()
    if (!text || notes.length >= 100) {
      status.textContent = text ? 'Limite de 100 commentaires.' : 'Saisissez un commentaire avant de cliquer.'
      return
    }
    const rect = canvas.getBoundingClientRect()
    const [x,y] = view.viewport.convertToPdfPoint(
      (event.clientX-rect.left)*canvas.width/rect.width,
      (event.clientY-rect.top)*canvas.height/rect.height)
    const note = {hash,page:view.n,x,y,text}
    notes.push(note)
    drawNote(canvas,view.viewport,note)
    element('li',null,'Page '+note.page+' · '+text,list)
    comment.value = ''
    status.textContent = 'Commentaire ajouté à la page '+note.page+'.'
  }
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
