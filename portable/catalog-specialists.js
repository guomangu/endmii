// Interactive lookups only. No path, opaque Drive identifier or artwork URL
// is accepted as an argument. Never infer a performer from a composer.
const mbid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const ark=/^cb[0-9]{8}[a-z0-9]$/
const book=/^OL[1-9]\d{0,12}W$/
const composer=/^[1-9]\d{0,7}$/
export const identifiedClient=()=>globalThis.guuuCatalogSegments===true &&
  /Endmii\/0\.1\.0 \(https:\/\/github\.com\/guomangu\/endmii\)/.test(globalThis.navigator?.userAgent||'')
export function additionalCreditUrl(item){
  if(typeof item?.id!=='string') return ''
  const id=item.id
  switch(item.provider){
    case 'BnF':return ark.test(id)?'https://catalogue.bnf.fr/ark:/12148/'+id:''
    case 'Open Library':return book.test(id)?'https://openlibrary.org/works/'+id:''
    case 'Open Opus':return composer.test(id)?'https://api.openopus.org/composer/list/ids/'+id+'.json':''
    case 'MusicBrainz':return mbid.test(id)?'https://musicbrainz.org/release/'+id:''
    default:return ''
  }
}
export function renderAdditionalCredit(parent,item){
  const href=additionalCreditUrl(item)
  if(!href) return
  const link=document.createElement('a')
  link.href=href
  link.rel='noopener noreferrer'
  link.target='_blank'
  const date=new Date(item.fetchedAt)
  link.textContent=item.provider+(item.provider==='BnF'?' · Bibliothèque nationale de France · Licence Ouverte':'')+
    (Number.isFinite(date.getTime())?' · '+date.toLocaleDateString('fr'):'')
  parent.append(link)
  return link
}
