import {shopPanel} from './catalog-shop-panel.js'
import {identifiedClient,specialistPanel} from "./catalog-specialists.js"
export {additionalCreditUrl,renderAdditionalCredit} from "./catalog-specialists.js"
import {wikiId} from './catalog-editorial.js'

// enabled means eligible on this client, never consent. No generic URL input.
export const providerMatrix=Object.freeze([
  ['tvmaze','TVmaze',true,'Séries et épisodes · CC BY-SA'],
  ['wikidata','Wikidata',true,'Identités et relations · CC0'],
  ['wikipedia','Wikipédia FR',true,'Extrait sur demande après identification · CC BY-SA'],
  ['itunes','iTunes',true,'Boutique française · recherche textuelle ponctuelle, sans conservation'],
  ['musicbrainz','MusicBrainz',identifiedClient(),identifiedClient()?'Éditions · usage non commercial':'Requiert le Drive GTK identifié'],
  ['coverart','Cover Art Archive',true,'Disponibilité selon MusicBrainz · consultation externe sans téléchargement de pochette'],
  ['openopus','Open Opus',true,'Compositeur confirmé sur la fiche musicale'],
  ['anilist','AniList',false,'Suivi de séries · les conditions excluent les services concurrents sans autorisation'],
  ['openlibrary','Open Library',true,'Livre audio · recherche ponctuelle de l’œuvre'],
  ['bnf','BnF SRU',true,'Livre audio · notice bibliographique sur demande']
].map(([id,label,enabled,reason])=>Object.freeze({id,label,enabled,reason})))

const api=(host,params)=>'https://'+host+'/w/api.php?'+new URLSearchParams({
  ...params,format:'json',formatversion:'2',origin:'*'
})
const validPage=id=>Number.isSafeInteger(id)&&id>0
const check=value=>{if(!value) throw Error('Notice indisponible ou incomplète.')}
async function read(request,spec){
  const res=await request(spec,{headers:{'Api-User-Agent':'Endmii/0.1 (https://github.com/guomangu/endmii)'},
    credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'})
  check(res.ok && /^application\/json\b/i.test(res.headers.get('content-type')) && res.body)
  const reader=res.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true})
  let text='',size=0
  try{
    while(true){
      const {done,value}=await reader.read()
      if(done) break
      size+=value.byteLength
      check(size<=512000)
      text+=decoder.decode(value,{stream:true})
    }
  }finally{await reader.cancel().catch(()=>{})}
  const data=JSON.parse(text+decoder.decode())
  check(data && !data.error && !data.errors && !data.warnings)
  return {data,save:!/(?:no-store|no-cache)/i.test(res.headers.get('cache-control')||'')}
}

// Resolve only a confirmed identity. Verify the backlink rather than assuming
// a similarly named page is the requested edition or person.
export async function frenchIntro(id,request,allowed){
  check(wikiId(id)&&allowed())
  const link=await read(request,{provider:'wikidata',operation:'details',kind:'sitelinks',
    url:api('www.wikidata.org',{action:'wbgetentities',ids:id,props:'sitelinks',sitefilter:'frwiki'})})
  const entity=link.data.entities?.[id], title=entity?.sitelinks?.frwiki?.title
  check(allowed() && entity?.id===id && typeof title==='string' && title.trim() && title.length<=255 && !/[|\u0000-\u001f]/.test(title))
  const result=await read(request,{provider:'wikipedia',operation:'details',kind:'extract',
    url:api('fr.wikipedia.org',{action:'query',prop:'extracts|pageprops',exintro:'1',explaintext:'1',
      exchars:'1200',titles:title,ppprop:'wikibase_item|disambiguation'})})
  const pages=result.data.query?.pages, page=pages?.[0]
  check(allowed() && pages?.length===1 && validPage(page?.pageid) && page.ns===0 &&
    page.pageprops?.wikibase_item===id && !Object.hasOwn(page.pageprops,'disambiguation') &&
    typeof page.extract==='string' && page.extract.trim())
  return {save:link.save&&result.save,fields:{biography:page.extract.trim().slice(0,1200),
    wikipediaPage:page.pageid,wikipediaEntity:id,wikipediaAt:Date.now()}}
}

export function wikipediaCredit(item){
  if(item?.provider!=='Wikidata'||!wikiId(item.id)||item.wikipediaEntity!==item.id||!validPage(item.wikipediaPage)) return null
  const label=document.createElement('small')
  function link(text,url){
    const a=document.createElement('a')
    a.textContent=text
    a.href=url
    a.target='_blank'
    a.rel='noopener noreferrer'
    label.append(a)
  }
  link('Extrait abrégé · contributeurs de Wikipédia','https://fr.wikipedia.org/?curid='+item.wikipediaPage)
  label.append(' · ')
  link('CC BY-SA 4.0','https://creativecommons.org/licenses/by-sa/4.0/')
  return label
}

export async function seriesOptions(title,request){
  check(typeof title==='string'&&title.length<=120&&/^[\p{L}\p{M}\p{N} .’'&(),!?+-]+$/u.test(title)&&
    /\p{L}/u.test(title)&&!/(?:\w\.\w{2,}|^[a-f0-9-]{24,}$|^(?:download|track|img|video) *\d*$)/i.test(title))
  const {data,save}=await read(request,{provider:'wikidata',operation:'search',kind:'series',
    url:api('www.wikidata.org',{action:'wbsearchentities',language:'fr',uselang:'fr',limit:'5',search:title})})
  check(Array.isArray(data.search)&&data.search.length<=5)
  return {save,items:data.search.filter(e=>wikiId(e?.id)&&typeof e.label==='string'&&e.label.trim()&&e.label.length<=240&&
    typeof e.description==='string'&&/série (?:télévisée|d’animation|animée)|television series/i.test(e.description))
    .map(e=>({provider:'Wikidata',id:e.id,name:e.label,summary:e.description.slice(0,600)}))}
}

export function additionalPanel(container,options){
  const shop=shopPanel(container,options)
  const stop=specialistPanel(container,options)
  const close=wikimediaPanel(container,options)
  if(shop||stop||close) return ()=>{shop?.();stop?.();close?.()}
}
function wikimediaPanel(container,{title,kind,signal,accept,request,allowed,enabled,existing}){
  if(!enabled?.('wikidata')||!request) return
  const intro=existing?.provider==='Wikidata'&&wikiId(existing.id)&&enabled('wikipedia')
  if(!intro && (existing?.id || kind!=='series' || !title)) return
  if(intro && existing.biography && wikipediaCredit(existing) && Date.now()-existing.wikipediaAt<30*86400000) return
  const box=document.createElement('section'), status=document.createElement('p')
  const control=new AbortController()
  const valid=()=>!control.signal.aborted&&!signal?.aborted&&box.isConnected&&allowed()&&enabled('wikidata')&&(!intro||enabled('wikipedia'))
  const send=spec=>{check(valid());return request({...spec,signal:control.signal,allowed:valid})}
  function button(label,fn){
    const b=document.createElement('button')
    b.type='button'
    b.textContent=label
    b.onclick=async()=>{
      if(!valid()) return
      b.disabled=true
      try{await fn()}catch{
        if(valid()){status.textContent='Opération différée ou notice indisponible. Consultez le suivi.';b.disabled=false}
      }
    }
    box.append(b)
  }
  const stop=()=>{control.abort();box.remove();signal?.removeEventListener('abort',stop)}
  signal?.addEventListener('abort',stop,{once:true})
  container.append(box)
  status.setAttribute('role','status')
  box.append(status)
  status.textContent=intro?'Wikidata recevra '+existing.id+' puis Wikipédia FR le titre public associé. Deux appels maximum hors reprises.':
    'Alternative pour la série · Wikidata recevra « '+title+' ». Un appel hors reprises.'
  button(intro?'Demander l’extrait français':'Rechercher plutôt sur Wikidata',async()=>{
    status.textContent='Recherche en cours…'
    const result=intro?await frenchIntro(existing.id,send,valid):await seriesOptions(title,send)
    if(!valid()) return
    const items=intro?[{...existing,...result.fields}]:result.items
    status.textContent=!items.length?'Aucune suggestion compatible.':result.save?'Vérifiez la correspondance.':'Consultation temporaire uniquement.'
    for(const item of items){
      const p=document.createElement('p')
      p.textContent=intro?item.biography:item.name+' · '+item.summary+' · '+item.id+' · Wikidata CC0'
      box.append(p)
      if(intro) box.append(wikipediaCredit(item))
      if(accept&&result.save) button(intro?'Conserver cet extrait':'Associer '+item.name,async()=>{
        await accept(intro?item:{...item,selectedAt:Date.now()})
        stop()
      })
    }
  })
  button('Annuler cette demande',stop)
  return stop
}
