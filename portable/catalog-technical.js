// Display only dimensions and track tags read from the media. A filename,
// editorial language or the presence of a sidecar does not attest a track.
const names=new Intl.DisplayNames(['fr'],{type:'language',fallback:'none'})
const aliases={fre:'fr',ger:'de',dut:'nl',chi:'zh',gre:'el',rum:'ro',cze:'cs'}
function language(code){
  if(typeof code!=='string'||!/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i.test(code)) return
  const base=code.toLowerCase().split('-')[0]
  if(['und','mul','zxx','mis'].includes(base)) return
  try{return names.of(aliases[base]||base)}catch{return}
}
export function technicalLabels(row,file=row){
  const info=row.technical
  const width=info?.width||file?.media?.width||row.media?.width
  const quality=Number.isInteger(width)&&width>0&&width<=16384?
    width>=3840?'4K':width>=1920?'1080p':width>=1280?'720p':'SD':undefined
  const languages=new Set()
  for(const [key,prefix] of [['audio','Audio'],['subtitles','Sous-titres']]){
    if(!Array.isArray(info?.[key])) continue
    for(const code of info[key].slice(0,32)){
      const name=language(code)
      if(name) languages.add(prefix+' · '+name)
    }
  }
  return {quality,languages:[...languages]}
}
