export type Stream = {index:number,type:'audio'|'subtitle',language:string,title:string}

export function tracks(metadata?:Record<string,unknown>):Stream[]{
  const probe=metadata?.FFprobe
  if(!probe || typeof probe!=='object' || !('streams' in probe) || !Array.isArray(probe.streams)) return []
  const result:Stream[]=[]
  for(const stream of probe.streams){
    if(!stream || !Number.isSafeInteger(stream.index) || stream.index<0 ||
      (stream.codec_type!=='audio' && stream.codec_type!=='subtitle')) continue
    const language=stream.tags?.language
    const title=stream.tags?.title
    result.push({index:stream.index,type:stream.codec_type,
      language:typeof language==='string'?language:'',
      title:typeof title==='string'?title:''})
  }
  return result
}

export function remuxMime(name:string):string{
  if(/\.webm$/i.test(name)) return 'video/webm'
  if(/\.(mp4|m4v|mkv)$/i.test(name)) return 'video/mp4'
  if(/\.ogv$/i.test(name)) return 'video/ogg'
  return 'audio/ogg'
}

export function trackLabel(stream:Stream):string{
  const lang=stream.language
  let label=lang
  if(lang && lang!=='und'){
    try{label=new Intl.DisplayNames(['fr'],{type:'language'}).of(lang) || lang}catch{ /* Keep the original label. */ }
  }
  return ['Piste '+stream.index,label && lang!=='und'?label:'Langue inconnue',stream.title].filter(Boolean).join(' · ')
}
