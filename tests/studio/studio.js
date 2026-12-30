import {createRich,parseRich,stringifyRich,exportHtml,removeBlock} from './rich.js'

const el = id => document.getElementById(id)
function node(tag,text) {
  const item = document.createElement(tag)
  item.textContent = text
  return item
}
let doc = createRich(), selected = null, dirty = false
const status = (message,error=false) => {
  el('status').classList.toggle('error',error)
  el('status').textContent = message
}
function bind(id,fn,event='click') {
  el(id).addEventListener(event,async () => {
    try { await fn() } catch (error) { status(error.message,true) }
  })
}

for (const mode of ['pdf','rich']) bind(mode+'-tab',() => {
  el('rich').hidden = mode !== 'rich'
  el('pdf-frame').hidden = mode !== 'pdf'
  for (const id of ['pdf','rich']) el(id+'-tab').setAttribute('aria-pressed',String(mode === id))
})

function renderBlock(block) {
  const article = document.createElement('article')
  article.tabIndex = 0
  if (block.type === 'list') {
    const list = document.createElement('ul')
    for (const text of block.items) list.append(node('li',text))
    article.append(list)
  } else if (block.type === 'table') {
    const table = document.createElement('table')
    for (const row of block.rows) {
      const tr = table.insertRow()
      for (const cell of row) tr.insertCell().textContent = cell
    }
    article.append(table)
  } else article.append(node(block.type === 'heading' ? 'h2' : 'p',block.text))
  article.dataset.id = block.id
  article.onclick = () => {
    if (el('text').value && !confirm('Remplacer le texte en cours par ce bloc ?')) return
    select(block.id)
    el('type').value = block.type
    el('text').value = block.text ?? block.items?.join('\n') ?? block.rows.map(row => row.join('|')).join('\n')
  }
  article.onkeydown = event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      article.click()
    }
  }
  return article
}

function select(id) {
  selected = id
  for (const item of el('blocks').children) item.setAttribute('aria-current',String(item.dataset.id === id))
  for (const name of ['replace','remove','annotate']) el(name).disabled = !id
  el('anchor').textContent = id ? 'Bloc '+(doc.blocks.findIndex(b => b.id === id)+1)+' sélectionné' : 'Sélectionnez un bloc dans le document.'
}

function render(id) {
  el('blocks').replaceChildren(...doc.blocks.map(renderBlock))
  const numbers = new Map(doc.blocks.map((block,i) => [block.id,i+1]))
  el('comments').replaceChildren(...doc.comments.map(c =>
    node('p',(numbers.has(c.blockId) ? 'Bloc '+numbers.get(c.blockId) : 'Fil détaché')+'\n'+c.text)))
  select(id)
}

function snapshot() {
  return {...doc,title:el('title').value}
}
function change(fn,id) {
  const next = structuredClone(snapshot())
  fn(next)
  doc = parseRich(stringifyRich(next))
  dirty = true
  render(id)
  status('Modification en mémoire. Exportez le JSON avant de quitter.')
}
function edit(replace) {
  const type = el('type').value
  const text = el('text').value
  if (!text.trim()) throw new Error('Saisissez un contenu pour le bloc.')
  const id = replace ? selected : crypto.randomUUID()
  const block = {id,type}
  if (type === 'list') block.items = text.split('\n')
  else if (type === 'table') block.rows = text.split('\n').map(row => row.split('|').map(cell => cell.trim()))
  else block.text = text
  change(next => {
    if (replace) next.blocks[next.blocks.findIndex(b => b.id === id)] = block
    else next.blocks.push(block)
  },id)
  el('text').value = ''
}

bind('add',() => edit(false))
bind('replace',() => edit(true))
bind('remove',() => {
  change(next => removeBlock(next,selected),null)
  el('text').value = ''
})
bind('annotate',() => {
  const text = el('comment').value.trim()
  if (!text) throw new Error('Saisissez un commentaire.')
  change(next => next.comments.push({id:crypto.randomUUID(),blockId:selected,text}),selected)
  el('comment').value = ''
})

function unsaved() {
  return dirty || el('text').value || el('comment').value
}
bind('title',() => { dirty = true },'input')
bind('import',async () => {
  const file = el('import').files[0]
  el('import').value = ''
  if (!file) return
  if (file.size > 2*1024**2) throw new Error('Document supérieur à 2 Mio.')
  const next = parseRich(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))
  if (next.v!==1) throw new Error('Studio accepte uniquement la version 1. Ouvrez ce document v2 dans Notes synchronisées.')
  if (unsaved() && !confirm('Remplacer le document en mémoire ?')) return
  doc = next
  dirty = false
  el('title').value = doc.title
  el('text').value = el('comment').value = ''
  render(doc.blocks[0]?.id ?? null)
  status('Document importé.')
},'change')

for (const ext of ['json','html']) bind(ext,() => {
  const text = ext === 'json' ? stringifyRich(snapshot()) : exportHtml(snapshot())
  const link = document.createElement('a')
  link.download = 'document.'+ext
  link.href = URL.createObjectURL(new Blob([text],{type:ext === 'json' ? 'application/json' : 'text/html'}))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href),60000)
  if (ext === 'json') dirty = false
  status('Téléchargement '+ext.toUpperCase()+' demandé. Seuls les blocs validés sont exportés.'+
    (ext === 'html' ? ' Les commentaires restent privés.' : ''))
})
window.addEventListener('beforeunload',event => {
  if (unsaved()) {
    event.preventDefault()
    event.returnValue = true
  }
})
