// GUUU rich document v1/v2. Each revision is one bounded UTF-8 JSON document.
import {validateImage} from './rich-image.js'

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

export function safeLink(url){
  check(typeof url==='string' && url.length<=2048 && url.isWellFormed() &&
    /^https:\/\/[^/?#@]+(?:[/?#]|$)/i.test(url) && !/[\s\\\p{Cc}\p{Cf}]/u.test(url))
  // URL silently strips certain control characters and empty credentials.
  check(!/[\p{Cc}\p{Cf}]/u.test(decodeURIComponent(url)))
  const parsed=new URL(url)
  check(parsed.protocol==='https:' && parsed.hostname && !parsed.username && !parsed.password &&
    parsed.href.length<=2048)
  return parsed.href
}

function validate(doc){
  let remaining=limit
  function text(value,max){
    check(typeof value==='string' && value.length<=max && value.length<=remaining &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff]/u.test(value))
    remaining-=value.length
  }
  fields(doc,['v','title','blocks','comments'])
  check(doc.v===1 || doc.v===2)
  text(doc.title,512)
  list(doc.blocks,0,1024)
  list(doc.comments,0,1024)
  const blocks=new Set(), comments=new Set()
  let cells=0, images=0
  for(const block of doc.blocks){
    check(block && typeof block==='object')
    identifier(block.id,blocks)
    switch(block.type){
      case 'link':
        fields(block,['id','type','label','url'])
        text(block.label,512)
        text(block.url,2048)
        check(doc.v===2 && block.label.trim() && safeLink(block.url)===block.url)
        break
      case 'image':
        fields(block,['id','type','alt','data','width','height'])
        text(block.alt,512)
        check(doc.v===2 && block.alt.trim() && ++images<=8)
        text(block.data,4*Math.ceil(1024*1024/3))
        validateImage({data:block.data,width:block.width,height:block.height})
        break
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
  // JSON.parse keeps only the last duplicate key.
  // Count separators outside JSON strings, including when key names use escapes.
  let quoted=false, count=0
  for(let i=0;i<source.length;i++){
    if(quoted && source[i]==='\\') i++
    else if(source[i]==='"') quoted=!quoted
    else if(!quoted && source[i]===':') count++
  }
  check(count===4+3*doc.comments.length+doc.blocks.reduce((n,b)=>n+Object.keys(b).length,0))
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
      case 'link': return '<p>'+content(block.label)+' — <code>'+escape(block.url)+'</code></p>'
      case 'image': return '<img src="data:image/png;base64,'+block.data+'" alt="'+escape(block.alt)+
        '" width="'+block.width+'" height="'+block.height+'">'
      case 'heading': return '<h2>'+content(block.text)+'</h2>'
      case 'paragraph': return '<p>'+content(block.text)+'</p>'
      case 'list': return '<ul>'+block.items.map(item=>'<li>'+content(item)+'</li>').join('')+'</ul>'
      case 'table': return '<table><tbody>'+block.rows.map(row=>
        '<tr>'+row.map(cell=>'<td>'+content(cell)+'</td>').join('')+'</tr>').join('')+'</tbody></table>'
    }
  })
  return ['<!doctype html>','<html lang="fr"><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '+(doc.v===2?'img-src data:; ':'')+'base-uri \'none\'; form-action \'none\'">',
    '<title>'+escape(title)+'</title></head><body>','<h1>'+content(title)+'</h1>',...body,'</body></html>'].join('\n')
}
