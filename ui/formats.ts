import {Image,Music,FileVideo,FileText} from '@lucide/vue'

export const categories = { Images:Image, Musique:Music, Vidéos:FileVideo, Documents:FileText }
export type Category = keyof typeof categories
const formats = new Map<string,[Category,string]>()
function register(category:Category, types:Record<string,string>){
  for(const [suffix, mime] of Object.entries(types)) formats.set(suffix,[category,mime])
}
register('Images',{png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp'})
register('Musique',{wav:'audio/wav',mp3:'audio/mpeg',ogg:'audio/ogg',oga:'audio/ogg',opus:'audio/ogg',flac:'audio/flac',m4a:'audio/mp4',aac:'audio/aac'})
register('Vidéos',{mkv:'video/x-matroska',mp4:'video/mp4',webm:'video/webm',ogv:'video/ogg',m4v:'video/mp4'})
register('Documents',{pdf:'application/pdf',txt:'text/plain',md:'text/plain',json:'text/plain',csv:'text/plain',log:'text/plain'})
export const extracted = 'text/x-guuu-extracted'
register('Documents',{docx:extracted,pptx:extracted,xlsx:extracted,odt:extracted,ods:extracted,odp:extracted})
// Les extensions classées sans MIME ne déclenchent aucune lecture.
const catalogOnly:Record<Category,string[]> = {
  Images:['heic','heif','tif','tiff','avif','bmp','ico','svg','dng','raw','jxl'],
  Musique:['wma','aif','aiff','alac','ape','mid','midi','amr','mka'],
  Vidéos:['mov','avi','wmv','mpeg','mpg','m2ts','flv','3gp','vob'],
  Documents:['doc','xls','ppt','rtf','epub','html','htm','pages','numbers','key']
}
for(const label of Object.keys(catalogOnly) as Category[]){
  for(const suffix of catalogOnly[label]) formats.set(suffix,[label,''])
}
export function format(entry:{name:string,folder:boolean}){
  if(entry.folder) return
  const dot=entry.name.lastIndexOf('.')
  if(dot>=0) return formats.get(entry.name.slice(dot+1).toLowerCase())
}
