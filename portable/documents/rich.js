// GUUU rich document v1. Each revision is one bounded UTF-8 JSON document.
const limit=2*1024*1024
const encoder=new TextEncoder()

function check(ok){
  if(!ok) throw new TypeError('Document riche invalide ou limite dépassée.')
}
function fields(value,names){
  check(value!==null && typeof value==='object' && Object.getPrototypeOf(value)===Object.prototype)
  check(Object.keys(value).length===names.length && names.every(name=>Object.hasOwn(value,name)))
}
function list(value,min,max){
  check(Array.isArray(value) && value.length>=min && value.length<=max)
}
function identifier(id,seen){
  check(typeof id==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) && !seen.has(id))
  seen.add(id)
}
function bounded(text){
  check(typeof text==='string' && text.length<=limit && encoder.encode(text).length<=limit)
  return text
}

function validate(doc){
  let remaining=limit
  function text(value,max){
    check(typeof value==='string' && value.length<=max && value.length<=remaining &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff]/u.test(value))
    remaining-=value.length
  }
  fields(doc,['v','title','blocks','comments'])
  check(doc.v===1)
  text(doc.title,512)
  list(doc.blocks,0,1024)
  list(doc.comments,0,1024)
  const blocks=new Set(), comments=new Set()
  let cells=0
  for(const block of doc.blocks){
    check(block && typeof block==='object')
    identifier(block.id,blocks)
    switch(block.type){
      case 'heading':
      case 'paragraph':
        fields(block,['id','type','text'])
        text(block.text,65536)
        break
      case 'list':
        fields(block,['id','type','items'])
        list(block.items,1,256)
        for(const item of block.items) text(item,4096)
        break
      case 'table':
        fields(block,['id','type','rows'])
        list(block.rows,1,256)
        for(const row of block.rows){
          list(row,1,32)
          cells+=row.length
          check(cells<=16384 && row.length===block.rows[0].length)
          for(const cell of row) text(cell,4096)
        }
        break
      default: check(false)
    }
  }
  for(const comment of doc.comments){
    fields(comment,['id','blockId','text'])
    identifier(comment.id,comments)
    check(comment.blockId===null || blocks.has(comment.blockId))
    text(comment.text,4096)
  }
  return doc
}

export function createRich(title='Document'){
  return validate({v:1,title,blocks:[],comments:[]})
}

export function parseRich(source){
  const doc=validate(JSON.parse(bounded(source)))
  // JSON.parse keeps only the last duplicate key. Each v1 child has three fields.
  // Count separators outside JSON strings, including when key names use escapes.
  let quoted=false, count=0
  for(let i=0;i<source.length;i++){
    if(quoted && source[i]==='\\') i++
    else if(source[i]==='"') quoted=!quoted
    else if(!quoted && source[i]===':') count++
  }
  check(count===4+3*(doc.blocks.length+doc.comments.length))
  return doc
}

export function stringifyRich(doc){
  return bounded(JSON.stringify(validate(doc)))
}

export function encodeRich(doc){
  return encoder.encode(stringifyRich(doc))
}

export function decodeRich(bytes){
  check(bytes instanceof Uint8Array && bytes.length<=limit)
  return parseRich(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes))
}

export function removeBlock(doc,id){
  validate(doc)
  const index=doc.blocks.findIndex(block=>block.id===id)
  check(index!==-1)
  doc.blocks.splice(index,1)
  for(const comment of doc.comments) if(comment.blockId===id) comment.blockId=null
  return doc
}

const escaped={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}
const escape=text=>text.replace(/[&<>"']/g,ch=>escaped[ch])
const content=text=>escape(text).replace(/\r\n?|\n/g,'<br>')

// Render only public content. The private comment threads remain in the JSON revision.
export function exportHtml(doc){
  const {title,blocks}=parseRich(stringifyRich(doc))
  const body=blocks.map(block=>{
    switch(block.type){
      case 'heading': return '<h2>'+content(block.text)+'</h2>'
      case 'paragraph': return '<p>'+content(block.text)+'</p>'
      case 'list': return '<ul>'+block.items.map(item=>'<li>'+content(item)+'</li>').join('')+'</ul>'
      case 'table': return '<table><tbody>'+block.rows.map(row=>
        '<tr>'+row.map(cell=>'<td>'+content(cell)+'</td>').join('')+'</tr>').join('')+'</tbody></table>'
    }
  })
  return ['<!doctype html>','<html lang="fr"><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'">',
    '<title>'+escape(title)+'</title></head><body>','<h1>'+content(title)+'</h1>',...body,'</body></html>'].join('\n')
}
