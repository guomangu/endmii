import {createRich,parseRich,stringifyRich,removeBlock,exportHtml} from './rich.js'

const names={heading:'Titre',paragraph:'Paragraphe',list:'Liste',table:'Tableau'}
const pageSize=8
function node(tag,kind,text){
  const el=document.createElement(tag)
  if(kind) el.className='rich-'+kind
  if(text!==undefined) el.textContent=text
  return el
}

export function richEditor(container,onChange,readOnly=false){
  let doc, first=0, alert
  const downloads=new Set()
  container.classList.add('rich-editor')

  function clear(){
    for(const url of downloads) URL.revokeObjectURL(url)
    downloads.clear()
    doc=alert=null
    first=0
    container.hidden=true
    container.replaceChildren()
  }
  function load(input=createRich()){
    const verified=parseRich(stringifyRich(input))
    clear()
    doc=verified
    container.hidden=false
    render()
  }
  function value(){
    return doc ? structuredClone(doc) : null
  }
  function button(kind,label,run){
    const el=node('button',kind,label)
    el.type='button'
    el.onclick=()=>{ if(container.contains(el)) run() }
    return el
  }
  function issue(){
    alert.textContent='Modification refusée. Vérifiez les caractères et les limites du document (2 Mio maximum).'
  }
  function change(apply,focus,offset=first){
    const next=value()
    try{
      apply(next)
      stringifyRich(next)
    }catch{ return issue() }
    doc=next
    first=Math.min(offset,Math.floor(Math.max(0,doc.blocks.length-1)/pageSize)*pageSize)
    render()
    onChange()
    const targets=container.querySelectorAll(focus)
    targets[targets.length-1]?.focus()
  }
  function field(kind,label,target,key,rows=1){
    const el=node('textarea',kind)
    el.setAttribute('aria-label',label)
    el.rows=rows
    el.readOnly=readOnly
    el.autocomplete='off'
    el.spellcheck=false
    el.value=target[key]
    if(!readOnly) el.oninput=()=>{
      if(!container.contains(el)) return
      const previous=target[key]
      target[key]=el.value
      try{ stringifyRich(doc) }
      catch{
        target[key]=previous
        el.value=previous
        issue()
        return
      }
      alert.textContent=''
      onChange()
    }
    return el
  }
  function add(type){
    const block={id:crypto.randomUUID(),type}
    if(type==='list') block.items=['']
    else if(type==='table') block.rows=[['',''],['','']]
    else block.text=''
    const index=doc.blocks.length
    change(next=>next.blocks.push(block), '[data-index="'+index+'"] textarea:first-of-type',
      Math.floor(index/pageSize)*pageSize)
  }
  function comments(parent,id,label){
    for(const [i,comment] of doc.comments.entries()){
      if(comment.blockId!==id) continue
      const line=node('div','thread')
      line.append(node('span',null,'Commentaire '+(i+1)),
        field('comment',label+' · Commentaire '+(i+1),comment,'text',2))
      if(!readOnly) line.append(button('remove-comment','Supprimer le commentaire',()=>{
        if(!comment.text || confirm('Supprimer ce commentaire ?'))
          change(next=>next.comments.splice(i,1),'.rich-title')
      }))
      parent.append(line)
    }
  }
  function renderBlock(block,index){
    const box=node('div','block')
    box.dataset.type=block.type
    box.dataset.index=index
    const label=names[block.type]+' '+(index+1)
    box.setAttribute('role','group')
    box.setAttribute('aria-label',label)
    box.append(node('span','caption',label))
    if(block.type==='list'){
      const list=node('ul')
      block.items.forEach((item,i)=>{
        const li=node('li')
        li.append(field('item',label+' · Élément '+(i+1),block.items,i))
        list.append(li)
      })
      box.append(list)
      if(!readOnly) box.append(button('add-item','Ajouter un élément',()=>{
        change(next=>next.blocks[index].items.push(''),'[data-index="'+index+'"] .rich-item')
      }))
    }else if(block.type==='table'){
      const scroll=node('div','scroll'),table=node('table'),body=node('tbody')
      table.setAttribute('aria-label',label)
      block.rows.forEach((row,r)=>{
        const tr=node('tr')
        row.forEach((cell,c)=>{
          const td=node('td')
          td.append(field('cell',label+' · Ligne '+(r+1)+', colonne '+(c+1),row,c,2))
          tr.append(td)
        })
        body.append(tr)
      })
      table.append(body)
      scroll.append(table)
      box.append(scroll)
      if(!readOnly){
        const focus='[data-index="'+index+'"] .rich-cell'
        box.append(button('add-row','Ajouter une ligne',()=>{
          change(next=>next.blocks[index].rows.push(block.rows[0].map(()=>'')),focus)
        }),button('add-column','Ajouter une colonne',()=>{
          change(next=>next.blocks[index].rows.forEach(row=>row.push('')),focus)
        }))
      }
    }else box.append(field(block.type,label,block,'text',block.type==='heading'?1:4))
    comments(box,block.id,label)
    if(!readOnly) box.append(button('add-comment','Commenter ce bloc',()=>{
      change(next=>next.comments.push({id:crypto.randomUUID(),blockId:block.id,text:''}),
        '[data-index="'+index+'"] .rich-comment')
    }),button('remove-block','Supprimer le bloc',()=>{
      if(confirm('Supprimer ce bloc ? Ses commentaires seront conservés séparément.'))
        change(next=>removeBlock(next,block.id),'.rich-title')
    }))
    return box
  }
  function download(){
    const link=node('a')
    const url=URL.createObjectURL(new Blob([exportHtml(doc)],{type:'text/html;charset=utf-8'}))
    downloads.add(url)
    link.href=url
    link.download='document.html'
    link.click()
    setTimeout(()=>{if(downloads.delete(url)) URL.revokeObjectURL(url)},60000)
  }
  function render(){
    alert=node('p','error')
    alert.setAttribute('role','alert')
    container.replaceChildren(node('span','caption','Titre du document'),field('title','Titre du document',doc,'title'),alert)
    if(!readOnly){
      const bar=node('div','tools')
      for(const [type,name] of Object.entries(names))
        bar.append(button('add-'+type,'+ '+name,()=>add(type)))
      bar.append(button('export','Exporter en HTML sans commentaires',download))
      container.append(bar)
    }
    if(doc.blocks.length>pageSize){
      const pager=node('div','tools')
      const move=delta=>{first+=delta;render();container.querySelector('.rich-block textarea').focus()}
      if(first) pager.append(button('previous','Précédents',()=>move(-pageSize)))
      pager.append(node('span',null,'Blocs '+(first+1)+' à '+Math.min(first+pageSize,doc.blocks.length)+' sur '+doc.blocks.length))
      if(first+pageSize<doc.blocks.length) pager.append(button('next','Suivants',()=>move(pageSize)))
      container.append(pager)
    }
    for(let i=first;i<Math.min(first+pageSize,doc.blocks.length);i++)
      container.append(renderBlock(doc.blocks[i],i))
    if(doc.comments.some(c=>c.blockId===null)){
      const detached=node('div','detached')
      detached.append(node('h3',null,'Commentaires détachés'))
      comments(detached,null,'Bloc supprimé')
      container.append(detached)
    }
  }
  clear()
  return {load,clear,value}
}
