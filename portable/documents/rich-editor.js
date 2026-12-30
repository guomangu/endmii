import {createRich,parseRich,stringifyRich,removeBlock,exportHtml,safeLink} from './rich.js'
import {prepareImage} from './rich-image.js'

const names={heading:'Titre',paragraph:'Paragraphe',list:'Liste',table:'Tableau',link:'Lien',image:'Image'}
const pageSize=8
function node(tag,kind,text){
  const el=document.createElement(tag)
  if(kind) el.className='rich-'+kind
  if(text!==undefined) el.textContent=text
  return el
}

export function richEditor(container,onChange,readOnly=false){
  let doc, first=0, alert, draft
  const downloads=new Set()
  container.classList.add('rich-editor')

  function clear(){
    for(const url of downloads) URL.revokeObjectURL(url)
    downloads.clear()
    draft=null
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
  function change(apply,focus,offset=first,confirmed=false){
    const next=value()
    try{
      apply(next)
      stringifyRich(next)
    }catch{ return issue() }
    if(confirmed) draft=null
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
  function imageView(kind,{data,width,height},alt){
    const img=node('img',kind)
    img.alt=alt
    img.width=width
    img.height=height
    img.src='data:image/png;base64,'+data
    return img
  }
  function begin(type){
    if(draft){
      alert.textContent='Confirmez ou annulez d’abord l’ajout en cours.'
      draft.querySelector('input').focus()
      return
    }
    const image=type==='image'
    if(image && doc.blocks.filter(block=>block.type==='image').length>=8){
      alert.textContent='Un document peut contenir huit images au maximum.'
      return
    }
    alert.textContent=''
    const panel=draft=node('fieldset','draft')
    panel.append(node('legend',null,'Ajouter '+(image?'une image':'un lien')))
    function input(kind,title){
      const label=node('label',null,title)
      const control=node('input',kind)
      control.autocomplete='off'
      control.spellcheck=false
      label.append(control)
      panel.append(label)
      return control
    }
    const desc=input(image?'image-alt':'link-label',image?'Description de l’image':'Texte du lien')
    const source=input(image?'image-file':'link-url',image?'PNG ou JPEG local, 2 Mio maximum':'Adresse HTTPS')
    const preview=node('div','preview')
    preview.setAttribute('aria-live','polite')
    let prepared,attempt=0
    const submit=button(type+'-confirm','Confirmer l’ajout',()=>{
      const text=desc.value.trim()
      if(!text || text.length>512){
        alert.textContent='Saisissez un texte de 1 à 512 caractères.'
        desc.focus()
        return
      }
      const block={id:crypto.randomUUID(),type}
      if(image){
        if(!prepared) return
        Object.assign(block,{alt:text,data:prepared.data,width:prepared.width,height:prepared.height})
      }else{
        let url
        try{ url=safeLink(source.value) }
        catch{
          alert.textContent='Adresse refusée. Vérifiez le lien HTTPS.'
          source.focus()
          return
        }
        Object.assign(block,{label:text,url})
      }
      const index=doc.blocks.length
      change(next=>{
        next.v=2
        next.blocks.push(block)
      },'[data-index="'+index+'"]',Math.floor(index/pageSize)*pageSize,true)
    })
    if(image){
      source.type='file'
      source.accept='image/png,image/jpeg'
      submit.disabled=true
      source.onchange=async()=>{
        const ticket=++attempt
        const current=()=>draft===panel && ticket===attempt
        const guard=()=>{if(!current()) throw new DOMException('Ajout annulé','AbortError')}
        prepared=null
        submit.disabled=true
        alert.textContent=''
        preview.textContent=''
        const file=source.files[0]
        if(!file) return
        try{
          preview.textContent='Traitement de l’image…'
          if(!file.size || file.size>2*1024*1024) throw new RangeError()
          const result=await prepareImage(file,guard)
          guard()
          preview.replaceChildren(imageView('image-preview',result,'Aperçu local'),
            node('span',null,result.width+' × '+result.height+' pixels'))
          prepared=result
          submit.disabled=false
        }catch{
          if(!current()) return
          preview.textContent=''
          alert.textContent='Image refusée. Choisissez un PNG ou JPEG de 2 Mio et 2 millions de pixels maximum, sans dépasser 2 048 pixels par côté.'
        }
      }
    }else{
      source.inputMode='url'
      source.oninput=()=>{
        try{ preview.textContent=safeLink(source.value) }
        catch{ preview.textContent='' }
      }
    }
    panel.append(preview,submit,button('cancel','Annuler',()=>{
      draft=null
      panel.remove()
      alert.textContent=''
      container.querySelector('.rich-add-'+type).focus()
    }))
    container.querySelector('.rich-tools').after(panel)
    desc.focus()
  }
  function add(type){
    if(type==='link' || type==='image') return begin(type)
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
    box.tabIndex=-1
    box.dataset.type=block.type
    box.dataset.index=index
    const label=names[block.type]+' '+(index+1)
    box.setAttribute('role','group')
    box.setAttribute('aria-label',label)
    box.append(node('span','caption',label))
    if(block.type==='link'){
      const url=safeLink(block.url)
      box.append(node('p','link-text',block.label),node('bdi','address',url),
        button('link-open','Ouvrir le lien',()=>{
          if(confirm('Ouvrir cette adresse dans un nouvel onglet ?\n\n'+url))
            window.open(url,'_blank','noopener,noreferrer')
        }))
    }else if(block.type==='image'){
      box.append(imageView('image',block,block.alt),node('p','description',block.alt))
    }else if(block.type==='list'){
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
      if(draft) container.append(draft)
    }
    if(doc.blocks.length>pageSize){
      const pager=node('div','tools')
      const move=delta=>{first+=delta;render();container.querySelector('.rich-block').focus()}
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
