import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from '../catalog-engine.js'
import {centerGroups} from '../catalog-centers.js'
import {projectPage} from '../catalog-page.js'

const arc="04- Karakura's Battle",root='Animes/Bleach',path=root+'/'+arc
const byId=entries=>new Map(entries.map(r=>[r.id,r]))
function fixture(dir,names,extra={}){
  const folders=dir?dir.split('/').map((name,i)=>({name,id:'f'+i,parent:i?'f'+(i-1):'',folder:true})):[]
  const files=names.map((name,i)=>({id:String(i),parent:folders.at(-1)?.id||'',name,...extra,
    get blob(){throw Error('lecture du média')}}))
  const entries=[...folders,...files]
  const rows=analyze(entries).rows
  assert.equal(rows.length,names.length)
  const center=(name='Vidéos')=>centerGroups(name,byId(entries),byId(rows),[],()=>true,()=>true)
  return {rows,center}
}
const absolute=[167,168,169]
const stem='Bleach - # - Titre'
for(const [id,pattern,dir=path,ext='.mkv',extra={}] of [
  ['B01','Bleach - # - Le nouveau capitaine apparait ! Son nom est Shûsuke Amagai'],
  ['B02',stem],['B03','Bleach-#-Titre'],['B04','Bleach_#_Titre'],['B05','Bleach.#.Titre.1080p'],
  ['B06','[Team] '+stem],['B07','Bleach - # [1080p]'],['B08','Bleach - #',path.replace('Bleach','Bleach (2004)')],
  ['B09','Bleach E#'],['B10','#',root,'.mkv',{media:{duration:1430,width:1920,height:1080}}],['B11','#'],
  ['B12',stem,path+'/VF/1080p'],['B13',stem,path+'/Lot A/Disque 1'],
  ['B14',stem,path,'',{mime:'video/mp4'}],['B15',stem,path,'',{type:'video/mp4'}],
  ['B16',stem,path,'.m2ts'],['B18',stem,path,'.mkv',{media:{duration:20,width:320,height:240}}],
  ['H03','Hunter x Hunter - # - Titre','Animes/Hunter × Hunter/'+arc]
]) test(id+' · '+pattern,async()=>{
  const {rows,center}=fixture(dir,absolute.map(n=>pattern.replace('#',n)+ext),extra)
  assert.deepEqual(rows.map(r=>r.absolute),absolute)
  assert.ok(rows.every(r=>r.type==='series'&&r.season==null))
  if(id==='B18') assert.ok(rows.every(r=>r.warnings?.length))
  const groups=await center()
  assert.equal(groups.size,1)
  assert.equal([...groups.values()][0].length,3)
  if(id==='B02'){
    const families=projectPage([...groups.values()]).families
    assert.equal(families.flatMap(f=>f.groups).flatMap(g=>g.visible).length,1)
    assert.ok(families.some(f=>f.label==='Animés'))
  }
})
for(const [id,suffix] of [['H01',''],['H02',' - Titre']]) test(id+' · 148 positions',async()=>{
  const prefix='[Refrain] Hunter x Hunter (2011)',tech=' VF VOSTFR [1080p]'
  const ns=Array.from({length:148},(_,i)=>i+1)
  const {rows,center}=fixture(prefix+' (01-148)'+tech,ns.map(n=>prefix+' - '+String(n).padStart(2,'0')+suffix+tech+'.mkv'))
  assert.deepEqual(rows.map(r=>r.absolute).sort((a,b)=>a-b),ns)
  assert.ok(rows.every(r=>r.year===2011&&r.type==='series'&&r.title==='Hunter x Hunter'))
  assert.equal((await center()).size,1)
})
for(const [i,name] of ['Orbite.S01E01','[Team] Orbite.S01E01','Orbite.S01E01 - Titre','01'].entries())
  test('S0'+(i+1)+' · '+name,()=>{
    const [r]=fixture(i===3?'Orbite/Saison 01 - Le début':'',[name+'.mkv']).rows
    assert.deepEqual([r.title,r.season,r.episodes],['Orbite',1,[1]])
  })
for(const [i,[dir,name,type]] of [['','Dune','unknown'],['Dune (2021)','Dune.1080p','film'],['','Dune.2021.1080p','film'],['Bonus','Trailer','bonus']].entries())
  test('X0'+(i+1)+' · '+name,async()=>{
    const {center,rows}=fixture(dir,[name+'.mkv'])
    assert.equal(rows[0].type,type)
    assert.equal([...(await center()).values()][0][0].type,type)
    if(type==='film') assert.equal(rows[0].year,2021)
  })
for(const [id,ext] of [['A01','mp3'],['A03','aiff']]) test(id+' · album '+ext,async()=>{
  const {center}=fixture('Artiste/Album',[1,2,3].map(n=>'0'+n+' - Chanson '+n+'.'+ext))
  assert.equal((await center('Musique')).size,1)
})
for(const numbered of [false,true]) test((numbered?'A04':'A02')+' · Rap',async()=>{
  const {center}=fixture('Rap',['Atlas','Rive'].map((a,i)=>(numbered?'0'+(i+1)+' - ':'')+a+' - Chanson.mp3'))
  assert.equal((await center('Musique')).size,2)
})
test('M01 · collection manga',()=>{
  const {rows}=fixture('Mangas/Bleach',[1,2,3].map(n=>'Bleach Tome 0'+n+'.cbz'))
  assert.equal(new Set(rows.map(r=>r.group)).size,1)
  assert.ok(rows.every(r=>r.type==='manga'))
})
test('G4 · titres numériques isolés, éditions et compilation prouvée',async()=>{
  for(const n of [1917,86,24,720,1080]){
    const [r]=fixture('',[n+'.mkv']).rows
    assert.ok(r.type==='unknown'&&r.review)
  }
  const {rows,center}=fixture('Mix',['01 - Atlas - Or.mp3','02 - Rive - Mer.mp3'],{knownTags:{album:'Port',albumArtist:'Various Artists'}})
  assert.ok(rows.every(r=>r.compilation))
  assert.equal((await center('Musique')).size,1)
  const versions=fixture('',['Rivage.S01E01.720p.mkv','Rivage.S01E01.1080p.mkv'])
  const groups=await versions.center()
  assert.equal(groups.size,1)
  assert.equal([...groups.values()][0].length,2)
})

test('Inventaire de contrôle indépendant · positions, abstentions, visibilité et collisions',async()=>{
  // [nom, dossier, famille attendue, adaptation, position absolue]
  const labels=[
    ['Nacre-31-Aube.mkv','a','series','Nacre 1998',31],
    ['Nacre_32_Nuit.mkv','a','series','Nacre 1998',32],
    ['Nacre - 33 - Midi.m2ts','a','series','Nacre 1998',33],
    ['Nacre - 31 - Aube.mkv','b','series','Nacre 2024',31],
    ['Nacre - 32 - Nuit.mkv','b','series','Nacre 2024',32],
    ['Quartz.S02E03.mkv','c','series','Quartz',null,2,3],
    ['[Studio] Quartz.S02E04.mkv','c','series','Quartz',null,2,4],
    ['Cobalt.S02E03.mkv','c','series','Cobalt',null,2,3],
    ['Étain.2019.720p.mkv','','film','Étain 2019'],
    ['Étain.2019.1080p.mkv','','film','Étain 2019'],
    ['Verre.1080p.mkv','d','film','Verre 2002'],
    ['Ambre.mkv','','unknown','?1'],
    ['77.mkv','','unknown','?2'],
    ['09.mkv','c','unknown','?3'],
    ['Falaise.S01E01.mkv','private','hidden','secret']
  ]
  const entries=[{name:'Animes',id:'an',folder:true},
    ...['Nacre (1998)','Nacre (2024)','Vidéos','Verre (2002)','Privé'].map((name,i)=>({name,id:['a','b','c','d','private'][i],folder:true,parent:i<2?'an':''})),
    ...labels.map(([name,parent],id)=>({name,parent,id:String(id)}))]
  const allowed=r=>r.parent!=='private'&&r.id!=='private'
  async function measure(api){
    const {rows}=api.analyze(entries.filter(allowed))
    const groups=await api.centerGroups('Vidéos',byId(entries),byId(rows),[],allowed,()=>true)
    const lists=[...groups.values()]
    const page=api.projectPage(lists)
    const exposed=new Set(page.families.flatMap(f=>f.groups).flatMap(g=>g.items).flat().map(r=>r.id))
    const visible=lists.flat()
    assert.ok(!visible.some(r=>labels[r.id][2]==='hidden'))
    const known=visible.filter(r=>r.type!=='unknown')
    const correct=known.filter(r=>{
      const [,,type,work]=labels[r.id]
      return r.type===type&&[r.title,r.year].filter(Boolean).join(' ')===work
    })
    const units=correct.filter(r=>{
      const [,,type,,abs,s,e]=labels[r.id]
      return type==='series'&&(abs?r.absolute===abs:r.season===s&&r.episodes?.includes(e))
    })
    const works=new Set(labels.filter(l=>l[2]==='series').map(l=>l[3]))
    return {
      sources:new Set(visible.map(r=>r.id)).size+'/14',
      precision:correct.length+'/'+known.length,
      abstentions:(visible.length-known.length)+'/'+visible.length,
      fragmented:[...works].filter(w=>lists.filter(l=>l.some(r=>labels[r.id][3]===w)).length>1).length+'/4',
      merged:lists.filter(l=>new Set(l.map(r=>labels[r.id][3])).size>1).length+'/'+lists.length,
      units:units.length+'/8',
      coverage:lists.filter(l=>l.every(r=>exposed.has(r.id))).length+'/'+lists.length
    }
  }
  if(process.env.V5_REFERENCE){
    const modules=await Promise.all(['engine','centers','page'].map(x=>import(new URL('catalog-'+x+'.js',process.env.V5_REFERENCE))))
    console.log('RC35',await measure(Object.assign({},...modules)))
  }
  const scores=await measure({analyze,centerGroups,projectPage})
  console.log('V5',scores)
  assert.deepEqual(scores,{sources:'14/14',precision:'11/11',abstentions:'3/14',fragmented:'0/4',merged:'0/9',units:'8/8',coverage:'9/9'})
})
