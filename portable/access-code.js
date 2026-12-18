// Both grammars only admit printable ASCII, so lengths here are UTF-8 bytes.
// GUUU1 wraps an exact legacy URL. GUUU2 holds only a protocol fragment.
// Neither representation encrypts a capability. Parsing performs no I/O.
export const maxTicket=1800, maxCode=2406, maxEnvelope=2712
const requireCode=ok=>{if(!ok) throw new Error('Code GUUU incomplet ou incompatible. Demandez le code original.')}
const base64=text=>btoa(text).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
const ascii=text=>typeof text==='string' && /^[!-~]+$/.test(text)

export function launchBase(text,approvedHost=''){
  requireCode(ascii(text) && text.length<=300 &&
    /^https:\/\/[a-z0-9.-]+(?::[1-9]\d{0,4})?(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(text))
  text=text.replace(/:443(?=\/|$)/,'')
  const url=new URL(text)
  const host=url.hostname
  requireCode(url.href===(text.endsWith('/')?text:text+'/') && url.href.length<=300 &&
    host!=='appassets.androidplatform.net' && !host.endsWith('.appassets.androidplatform.net') &&
    host.length<=253 && host.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) &&
    (host===approvedHost || (/\.[a-z]{2,63}$/.test(host) &&
    !/\.(localhost|local|internal|home|lan|corp|private|intranet|localdomain|arpa|onion|alt|test|invalid|example)$/.test(host))))
  return url.href
}
export function encodeTicket(ticket,native=false){
  requireCode(ascii(ticket) && ticket.length<=maxTicket &&
    (native?/^#(?:link|pair|access)=[A-Za-z0-9._-]+$/:/^https:\/\/[^#?]+#(?:link|pair|access)=[A-Za-z0-9._-]+$/).test(ticket))
  return (native?'GUUU2.':'GUUU1.')+base64(ticket)
}
export function unwrap(text,approvedHost=''){
  requireCode(ascii(text) && text.length<=maxEnvelope)
  const split=text.indexOf('#code=')
  if(split!==-1){
    const base=text.slice(0,split)
    requireCode(base.endsWith('/') && launchBase(base,approvedHost)===base.replace(/:443(?=\/)/,''))
    text=text.slice(split+6)
  }else if(text.startsWith('https://')) return {ticket:text,native:false}
  requireCode(text.length<=maxCode && /^GUUU[12]\.[A-Za-z0-9_-]+$/.test(text))
  const native=text.startsWith('GUUU2.')
  let ticket
  try{ticket=atob(text.slice(6).replaceAll('-','+').replaceAll('_','/'))}catch{requireCode(false)}
  requireCode(encodeTicket(ticket,native)===text)
  return {ticket,native}
}
