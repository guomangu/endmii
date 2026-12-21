// Use only a disposable Android 15 emulator running the AOSP WebView shell.
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {spawn,execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {launchFixture} from './launch-fixture.mjs'

const serial=process.argv[2]
assert.match(serial||'',/^emulator-\d+$/)
const adb=(...args)=>execFileSync('adb',['-s',serial,...args],{encoding:'utf8',timeout:15000})
assert.equal(adb('shell','getprop','ro.kernel.qemu').trim(),'1')
const vault=new Map(),reports=new Map(),token='/'+randomUUID()+'/'
const mixed=process.argv[3]==='mixed'
const automatic=mixed?undefined:process.argv[3]
const publisher=automatic||'web'
const roles=['web','fedora','android']
assert.ok(roles.includes(publisher))
async function scenario(role,publisher,automatic,mixed){
  const report=async state=>{
    const result=await fetch('report',{method:'POST',body:JSON.stringify({role,state})})
    return result.text()
  }
  try{
    const {createCatalog}=await import('./catalog-store.js')
    const {createKnowledge}=await import('./catalog-knowledge.js')
    const {createResumeStore}=await import('./catalog-resume-store.js')
    const {analyze}=await import('./catalog-engine.js')
    const sends=role===publisher
    const waiting=role==='android'&&!sends
    const requests=[]
    const local=window.fetch.bind(window)
    window.fetch=async (input,options)=>{
      const url=new URL(input,location.href)
      if(url.origin===location.origin) return local(input,options)
      requests.push(url.hostname)
      if(!automatic||!sends||url.origin!=='https://www.wikidata.org') throw Error('unexpected request')
      const q=url.searchParams
      if(q.get('search')==='Aube') return Response.json({search:[{id:'Q42',label:'Aube',description:'film de 2019'}]})
      const claim=value=>({mainsnak:{datavalue:{value}}})
      if(q.get('ids')==='Q42') return Response.json({entities:{Q42:{id:'Q42',labels:{fr:{value:'Aube'}},
        descriptions:{fr:{value:'Résumé synthétique'}},claims:{P31:[claim({id:'Q11424'})],
          P577:[claim({precision:11,time:'+2023-01-01T00:00:00Z'}),claim({precision:11,time:'+2019-01-01T00:00:00Z'})],P57:[claim({id:'Q7'})],P179:[claim({id:'Q8'})],P272:[claim({id:'Q9'})],P495:[claim({id:'Q30'}),claim({id:'Q142'})]}}}})
      if(q.get('ids')?.split('|').sort().join('|')==='Q142|Q30|Q7|Q8|Q9') return Response.json({entities:{
        Q30:{id:'Q30',labels:{fr:{value:'États-Unis'}}},Q142:{id:'Q142',labels:{fr:{value:'France'}}},
        Q8:{id:'Q8',labels:{fr:{value:'Horizons'}},descriptions:{fr:{value:'Cycle fictif'}}},
        Q9:{id:'Q9',labels:{fr:{value:'Studio fictif'}}},Q7:{id:'Q7',labels:{fr:{value:'Cinéaste fictif'}}}}})
      throw Error('unexpected query')
    }
    const {mount}=await import('./catalog-ui.js')
    const key=await crypto.subtle.importKey('raw',new Uint8Array(32),'AES-GCM',false,['encrypt','decrypt'])
    const identity={profileId:crypto.randomUUID(),origin:location.origin,prefix:'synthetic'}
    const entries=[{id:'a',name:'Films',folder:true,parent:''},{id:'v',name:automatic?'2019 Aube MULTI 1080p BluRay x265 AC3-Dam.mkv':'Aube.2019.mkv',parent:'a',size:500000000}]
    if(mixed){
      entries[0].name='Animes'
      entries.pop()
      entries.push({id:'pack',folder:true,parent:'a',name:'ghost in the shell (1995-2015) - 4 movies, 2 complete series, 4 ovas - 720p dual audio x264'})
      let parent='pack'
      for(let i=0;i<9;i++){
        const id='nested'+i
        entries.push({id,parent,folder:true,name:i===8?'b. stand alone complex (2002-06)':'Volume '+i})
        parent=id
      }
      entries.push({id:'special',parent,name:'ghost in the shell (s.a.c) - the laughing man ova (2005 - 720p dual audio).mkv'},
        {id:'film',parent:'pack',name:'Ghost in the Shell.1995.mkv'})
      for(let n=1;n<=3;n++) entries.push({id:'episode'+n,parent,name:'Ghost in the Shell S.A.C S01E0'+n+'.mkv'})
      entries.reverse()
    }
    const index=new Map(entries.map(e=>[e.id,e]))
    const remote={
      async list(prefix){return (await fetch('list?'+encodeURIComponent(prefix),{cache:'no-store'})).json()},
      async get(path){received++;return new Uint8Array(await (await fetch('blob?'+encodeURIComponent(path),{cache:'no-store'})).arrayBuffer())},
      async put(path,body){if(!(await fetch('blob?'+encodeURIComponent(path),{method:'PUT',body})).ok) throw Error('put')}
    }
    let scans=0,reads=0,received=0
    // A single authenticated block with video, audio and subtitle TrackEntry elements.
    async function* chunks(){
      reads++
      const bytes=new Uint8Array(4*1024**2)
      bytes.set([0x1a,0x45,0xdf,0xa3,0x80,0x18,0x53,0x80,0x67,0xac,0x16,0x54,0xae,0x6b,0xa7,
        0xae,0x8d,0x83,0x81,1,0xe0,0x88,0xb0,0x82,5,0,0xba,0x82,2,208,
        0xae,0x8a,0x83,0x81,2,0x22,0xb5,0x9c,0x83,102,114,97,
        0xae,0x8a,0x83,0x81,17,0x22,0xb5,0x9c,0x83,101,110,103])
      yield bytes
    }
    const session={chunks,id:'synthetic',openCatalogKnowledge:()=>createKnowledge(session,key,identity),
      openResumeStore:()=>createResumeStore(session,key,identity),access:'owner',signal:new AbortController().signal,entries,revision:1,hasEntry:id=>index.has(id),
      openMediaCatalog:()=>createCatalog(session,key,identity,remote),
      async refreshCatalogIndex(){scans++;return {at:Date.now()}}}
    const seed=await session.openMediaCatalog()
    await seed.load()
    const state={remoteCatalog:true,consentChosen:true}
    if(automatic) Object.assign(state,{metadataTaskId:crypto.randomUUID(),automaticRoots:['a'],followedRoots:['a'],
      onlineConfig:{profile:'standard',enabled:true,automatic:true,limits:{daily:sends?1200:0},providers:['wikidata']}})
    if(waiting) state.analysisRun={id:crypto.randomUUID(),stage:'waiting',remaining:45,roots:['a'],attempt:1,retryAt:Date.now()+3600000}
    await seed.save(automatic&&sends?analyze(entries).rows:[],state)
    seed.close()
    let last,failed=false
    let playback
    const view=mount(session,{play:(files,selected=files[0])=>{playback=[files.map(f=>f.id).join(','),selected?.id]},index:()=>index,mediaProgress:e=>last=e,report:error=>{failed=String(error?.stack||error||'unknown')}})
    await view.load()
    if(sends&&!automatic) await view.start(['a'])
    if(automatic&&sends){
      for(let i=0;i<150&&!failed&&!['done','partial','failed'].includes(last?.phase);i++)
        await new Promise(resolve=>setTimeout(resolve,200))
      if(last?.origin!=='auto'||last.phase!=='done'||last.matched!==1)
        throw Error('automatic '+last?.phase+' '+last?.summary+' '+failed)
    }
    if(mixed){
      const db=await session.openMediaCatalog()
      const {rows}=await db.load()
      db.close()
      if(!sends&&!received) throw Error('missing remote read')
      if(rows.length!==5||rows.some(r=>r.sagaHint?.anchor!=='pack'||r.conflicts?.length)||
        Number(rows.find(r=>r.id==='special')?.year)!==2005||requests.length||scans!==Number(sends))
        throw Error('mixed catalogue '+JSON.stringify(rows.map(r=>[r.type,r.id,r.sagaHint?.anchor])))
      const find=async selector=>{
        for(let i=0;i<100;i++){
          const node=document.querySelector(selector)
          if(node) return node
          await new Promise(resolve=>setTimeout(resolve,30))
        }
        throw Error('missing '+selector)
      }
      const saga=await find('.mc-saga-card')
      if(!/ghost in the shell/i.test(saga.textContent)) throw Error('wrong saga')
      saga.click()
      const series=await find('.mc-grid .mc-card[data-type="series"]')
      if(document.querySelectorAll('.mc-grid .mc-card').length!==3) throw Error('wrong work count')
      const order=[...document.querySelectorAll('.mc-grid .mc-card')].flatMap(card=>card===series?
        ['episode1','episode2','episode3']:/laughing man/i.test(card.textContent)?['special']:['film'])
      const playSaga=[...document.querySelectorAll('button')].find(b=>b.textContent==='Lire la saga')
      playSaga.click()
      if(playback?.[0]!==order.join(',')||playback[1]!==order[0]) throw Error('saga playback '+playback)
      series.click()
      await find('.mc-units .mc-version')
      const row=document.querySelectorAll('.mc-units .mc-version')[1]
      const play=[...row.querySelectorAll('button')].find(b=>b.textContent==='Lire')
      play.click()
      if(playback?.[0]!=='episode1,episode2,episode3'||playback[1]!=='episode2') throw Error('play order '+playback)
      const cards=()=>Array.from(document.querySelectorAll('.mc-parent-saga .mc-film-card'))
      const special=cards().find(node=>/laughing man/i.test(node.textContent))
      if(!special||cards().length!==3) throw Error('missing related works')
      const choose=(node,label)=>Array.from(node.querySelectorAll('button')).find(b=>b.textContent===label).click()
      choose(special,'Voir la fiche')
      const current=await find('.mc-parent-saga .mc-film-card[aria-current=true]')
      if(!/laughing man/i.test(current.textContent)||cards().length!==3) throw Error('wrong current film')
      choose(current,'Lire')
      if(playback?.[0]!==order.join(',')||playback[1]!=='special') throw Error('film playback '+playback)
      if(requests.length) throw Error('unexpected online request from related cards')
      await report('done')
      return
    }
    const verify=row=>{
      if(requests.length!==(automatic&&sends?3:0)||scans!==Number(sends)) throw Error('unexpected replay '+requests.length+' '+scans)
      if(reads!==Number(!automatic&&sends)) throw Error('unexpected media reads '+reads)
      if(!automatic&&(row?.technical?.width!==1280||row.technical.audio[0]!=='fra'||row.technical.subtitles[0]!=='eng'))
        throw Error('track parity '+JSON.stringify(row?.technical))
      const item=row?.editorial
      if(automatic&&(!item?.automatic||item.id!=='Q42'||item.provider!=='Wikidata'||item.summary!=='Résumé synthétique'||
        item.country!=='États-Unis'||item.countries?.join('|')!=='États-Unis|France'||
        item.facts?.filter(f=>f.property==='P495').map(f=>f.id).join('|')!=='Q30|Q142'||
        item.sagaRelations?.[0]?.summary!=='Cycle fictif'||item.studios?.[0]!=='Studio fictif'||
        item.directors?.[0]!=='Cinéaste fictif'||String(item.year)!=='2019'||row.conflicts?.length)) throw Error('metadata parity '+JSON.stringify(item))
    }
    const initial=await session.openMediaCatalog()
    function verifyLocal(state){
      if(automatic&&state.onlineConfig?.limits?.daily!==(sends?1200:0)) throw Error('local budget overwritten')
    }
    const snapshot=await initial.load()
    verify(snapshot.rows[0])
    verifyLocal(snapshot.state)
    initial.close()
    const card=()=>document.querySelector('.mc-card:not(.mc-saga-card)')?.textContent||''
    if(!card().includes('Aube')) throw Error('initial card '+card()+' '+last?.phase)
    if(!sends&&last?.phase!=='received') throw Error('missing receipt')
    let target='Aurore',command=await report('ready')
    for(let i=0;i<200;i++){
      if(command==='edit'){
        const button=text=>[...document.querySelectorAll('button,summary')].find(b=>b.textContent===text)
        document.querySelector('.mc-card:not(.mc-saga-card)').click()
        button('Corriger l’identification').click()
        const input=document.querySelector('[aria-label="Titre corrigé"]')||[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Titre corrigé'))?.querySelector('input')
        input.value=target
        input.dispatchEvent(new Event('input',{bubbles:true}))
        button('Enregistrer le titre').click()
        document.activeElement.blur()
        command=await report('edited')
      }
      if(command==='pull') dispatchEvent(new Event('pageshow'))
      await new Promise(resolve=>setTimeout(resolve,200))
      if(failed) throw Error('catalog error')
      if(card().includes(target)){
        const check=await session.openMediaCatalog()
        const {rows,state}=await check.load()
        check.close()
        if(rows.length!==1||rows[0].title!==target) throw Error('parity')
        verify(rows[0])
        verifyLocal(state)
        if(waiting&&state.analysisRun?.attempt!==1) throw Error('lost retry')
        if(target==='Aurore'){
          if(waiting&&!document.querySelector('#catalog-progress').textContent.includes('45 recherches reportées')) throw Error('lost count')
          target='Crépuscule'
          command=await report('first')
          continue
        }
        await report('done')
        return
      }
      command=await report('waiting')
    }
    throw Error('timeout '+last?.phase)
  }catch(e){await report('error '+e.message+' '+e.stack?.slice(0,200))}
}
let edited=false,second=false
const server=createServer(async(req,res)=>{
  const path=req.url.split('?')[0],key=decodeURIComponent(req.url.split('?')[1]||'')
  res.setHeader('Cache-Control','no-store')
  if(!path.startsWith(token)) return res.writeHead(404).end()
  const name=path.slice(token.length)
  if(['web','fedora','android'].includes(name)){
    res.setHeader('Content-Type','text/html')
    return res.end(`<!doctype html><meta charset="utf-8"><main id="catalog-home"></main><aside id="catalog-progress"></aside><script type="module">(${scenario})('${name}','${publisher}',${!!automatic},${mixed})</script>`)
  }
  if(/^[a-z0-9-]+\.js$/.test(name)){
    res.setHeader('Content-Type','text/javascript')
    try{return res.end(await readFile(new URL('../'+name,import.meta.url)))}catch{return res.writeHead(404).end()}
  }
  const chunks=[]
  for await(const b of req) chunks.push(b)
  const data=Buffer.concat(chunks)
  if(name==='list') return res.end(JSON.stringify([...vault.keys()].filter(k=>k.startsWith(key))))
  if(name==='blob'){
    if(req.method==='PUT'){vault.set(key,data);return res.end()}
    return res.end(vault.get(key))
  }
  if(name==='report'){
    const {role,state}=JSON.parse(data)
    if(state!=='waiting'){reports.set(role,state);console.log(role,state)}
    if(mixed) return res.end()
    if(role==='fedora'&&!edited&&reports.size===3){edited=true;return res.end('edit')}
    if(!second&&role==='android'&&reports.size===3&&[...reports.values()].every(s=>s==='first')){
      second=true
      return res.end('edit')
    }
    const pull=second?reports.get('android')==='done':reports.get('fedora')==='first'&&reports.get(role)!=='first'
    return res.end(pull?'pull':'')
  }
  res.writeHead(404).end()
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const port=server.address().port,url='http://127.0.0.1:'+port+token
const browser=await launchFixture({loopback:true})
let gtk,reverse
async function wait(condition){
  for(let i=0;i<200;i++){
    if([...reports.values()].some(s=>s.startsWith('error'))) break
    if(condition()) return
    await delay(250)
  }
  throw Error(JSON.stringify([...reports]))
}
try{
  const page=await browser.newPage()
  page.on('pageerror',console.error)
  const launch=async role=>{
    if(role==='web') return page.goto(url+'web')
    if(role==='fedora'){
      gtk=spawn('python3',['-c',`import gi,sys
gi.require_version("WebKit2","4.1")
gi.require_version("Gtk","3.0")
from gi.repository import Gtk,WebKit2
window=Gtk.Window()
view=WebKit2.WebView.new_with_context(WebKit2.WebContext.new_ephemeral())
window.add(view)
window.show_all()
view.load_uri(sys.argv[1])
Gtk.main()`,url+'fedora'],{stdio:'inherit'})
      return
    }
    adb('reverse','--no-rebind','tcp:'+port,'tcp:'+port)
    reverse=true
    adb('shell','am','start','-W','-a','android.intent.action.VIEW','-d',url+'android','-p','org.chromium.webview_shell')
  }
  await launch(publisher)
  await wait(()=>reports.has(publisher))
  for(const role of roles) if(role!==publisher) await launch(role)
  await wait(()=>reports.size===3&&[...reports.values()].every(s=>s==='done'))
  if(mixed) assert.ok(vault.size>=1) // One publication, without the two manual edits.
  else assert.ok(vault.size>=3)
  for(const bytes of vault.values()) assert.ok(!['ghost in the shell','the laughing man','Aurore','Crépuscule','Cinéaste fictif','Résumé synthétique'].some(text=>bytes.includes(text)))
}finally{
  gtk?.kill()
  server.close()
  server.closeAllConnections()
  await browser.close()
  if(reverse) adb('reverse','--remove','tcp:'+port)
}
