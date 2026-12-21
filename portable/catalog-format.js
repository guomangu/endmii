// Physical admission only. The viewer remains responsible for actual decoding.
import {media} from './play-queue.js'
export const audio=/^(?:mp3|m4a|aac|wav|ogg|oga|opus|flac|aiff|wma|m4b)$/
export const video=/^(?:mp4|m4v|mov|webm|mkv|ogv|avi|wmv|mpg|mpeg|m2ts|flv)$/
const image=/^(?:png|jpe?g|gif|webp|heic|avif|bmp|tiff?|svg)$/
const document=/^(?:pdf|txt|md|docx?|pptx?|xlsx?|od[tsp]|json|csv|log|srt|vtt)$/
const unsafe=/(?:^|\.)(?:exe|bat|cmd|js|scr|zip|pdf|srt|vtt|ass|ssa|sub|nfo|part|tmp|crdownload)(?:\.[^.]+)?$/i
const declared=value=>typeof value==='string'?value.trim().toLowerCase().split(';')[0].trim():''
const nonMedia=/^(?:text\/|application\/(?:pdf|zip|json|x-msdownload|javascript|x-subrip)$)/
const physical=mime=>/^(?:image|video|audio)\/.+/.test(mime)?mime.split('/')[0]:''
export function describeFormat(entry){
  const raw=typeof entry.name==='string'?entry.name:''
  const name=raw.trimEnd()
  const extension=/\.([a-z0-9]{1,12})$/i.exec(name)?.[1].toLowerCase()||''
  const a=declared(entry.mime), b=declared(entry.type)
  const mime=physical(a)?a:physical(b)?b:a||b
  const fromMime=physical(mime)
  const extFamily=video.test(extension)?'video':audio.test(extension)?'audio':
    image.test(extension)?'image':document.test(extension)?'document':''
  const suspicious=unsafe.test(name)
  const conflict=!!(fromMime&&extFamily&&extFamily!==fromMime)||
    !!(physical(a)&&physical(b)&&physical(a)!==physical(b))||
    (['audio','video','image'].includes(fromMime||extFamily)&&(nonMedia.test(a)||nonMedia.test(b)))
  const family=fromMime||extFamily||'other'
  const classifiable=!conflict&&!suspicious&&['audio','video'].includes(family)
  return {family,extension,mime,source:fromMime?'mime':extFamily?'extension':'unknown',
    conflict,suspicious,classifiable,playable:classifiable&&media({name:raw})}
}
