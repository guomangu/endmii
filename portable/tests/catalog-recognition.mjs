import {test} from 'node:test'
import assert from 'node:assert/strict'
import {analyze,analyzeSteps,compareRows} from '../catalog-engine.js'
import {groupStats} from '../catalog-relations.js'

const folder=(id,name,parent='')=>({id,name,parent,folder:true})
const file=(id,name,parent='')=>({id,name,parent,get blob(){throw Error('lecture interdite')}})
const pack=folder('p','[Refrain] Hunter x Hunter (2011) (01-148) VF VOSTFR [1080p]')
const episode=n=>file('e'+n,'[Refrain] Hunter x Hunter (2011) - '+String(n).padStart(2,'0')+' VF VOSTFR [1080p].mkv','p')
const episodes=Array.from({length:148},(_,i)=>episode(i+1))
test('G09 G11 G24 · positions présentes et branches mixtes',()=>{
  const mixed=Array.from({length:384},(_,i)=>file('m'+i,'Film '+i+' (2020).mkv','p'))
  const entries=[pack,...episodes,...mixed]
  const {rows}=analyze(entries)
  assert.deepEqual([...analyzeSteps(entries.reverse(),null,7)].flatMap(p=>p.rows).sort(compareRows),rows)
  const series=rows.filter(r=>r.type==='series')
  assert.equal(new Set(series.map(r=>r.group)).size,1)
  assert.ok(series.every(r=>r.title==='Hunter x Hunter'&&r.year===2011&&r.season==null&&r.releaseGroup==='Refrain'&&!r.review))
  assert.deepEqual(series.map(r=>r.absolute),episodes.map((_,i)=>i+1))
  assert.deepEqual(series[0].expectedRange,[1,148])
  assert.equal(rows.filter(r=>r.type==='film').length,384)
  assert.equal(groupStats(analyze([pack,...episodes.slice(0,10)]).rows).episodes,10)
})
test('G10 G12 · adaptations, contexte profond, hors plage et saisons explicites',()=>{
  const data=[pack,episode(1),episode(149),folder('old',pack.name.replace('2011','1999')),
    file('old1',episode(1).name.replace('2011','1999'),'old'),
    folder('arc','Arc 03','p'),folder('fr','Sous-titres FR','arc'),folder('q','Qualité','fr'),
    file('deep','112.mkv','q'),file('ova','Hunter x Hunter OVA.mkv','p'),
    file('film','Hunter x Hunter Film (2013).mkv','p'),file('f2','Hunter x Hunter Film II (2014).mkv','p'),
    file('x','HUNTER × HUNTER - 002.mkv','p'),file('y','Hunter.X.Hunter.003.mkv','p'),file('z','004v2.mkv','p'),
    file('s1','Nord (2020) S01E01.mkv','a'),file('s2','Nord (2020) S01E02.mkv','b'),folder('a','A'),folder('b','B')]
  const r=Object.fromEntries(analyze(data).rows.map(r=>[r.id,r]))
  assert.notEqual(r.old1.group,r.e1.group)
  assert.equal(r.e149.review,true)
  assert.equal(r.deep.arc,'03')
  assert.deepEqual([r.x,r.y,r.z,r.deep].map(x=>x.absolute),[2,3,4,112])
  assert.equal(r.ova.type,'bonus')
  assert.equal(r.film.type,'film')
  assert.notEqual(r.film.group,r.f2.group)
  assert.equal(r.s1.group,r.s2.group)
})
test('G13 G14 G15 · crédits, supports distincts, noms personnels',()=>{
  const files=[folder('artists','Various Artists'),folder('album','Orbite','artists'),folder('cd','Disc 2','album'),
    file('track','01 - X feat. Y - Orbite.mp3','cd'),file('lossless','01 - X feat. Y - Orbite.flac','cd'),
    file('remix','02 - X feat. Y - Orbite Remix.flac','cd'),file('book','Orbite.epub'),file('comic','Orbite T03.cbz'),
    file('anime','Orbite S01E01.mkv'),file('vid','VID_20240102.mp4'),file('img','IMG_0001.mp4')]
  const r=Object.fromEntries(analyze(files).rows.map(r=>[r.id,r]))
  assert.deepEqual(r.track.artists,['X','Y'])
  assert.equal(r.track.group,r.lossless.group)
  assert.notEqual(r.track.title,r.remix.title)
  assert.equal(r.comic.volume,3)
  assert.equal(new Set([r.track,r.book,r.comic,r.anime].map(x=>x.group)).size,4)
  assert.ok(r.vid.review&&r.img.review)
})

test('G11 · corpus mixte indépendant, 148 épisodes et 384 voisins de huit familles',()=>{
  const families=[
    ['film',n=>'À la dérive '+n+' (2019).mkv'],
    ['series',n=>'Небо S00E'+n+'.mp4'],
    ['series',n=>'星空 S02E'+n+'.mkv'],
    ['unknown',n=>'VID_20240703_'+n+'.mp4'],
    ['bonus',n=>'OVA spécial '+n+'.mkv'],
    ['music',n=>'Nora - Aube - '+n+' - Rivage.mp3'],
    ['manga',n=>'銀河 Vol.3 Ch.'+n+'.5.cbz'],
    ['book',n=>'Lumière T'+n+'.epub']
  ]
  const labels=new Map()
  const mixed=families.flatMap(([type,name],i)=>Array.from({length:48},(_,j)=>{
    const id=i+'-'+j
    labels.set(id,type)
    return file(id,name(j+1),'p')
  }))
  const data=[pack,...mixed,...episodes]
  const {rows}=analyze(data)
  assert.equal(rows.length,532)
  const target=rows.filter(r=>r.title==='Hunter x Hunter')
  assert.equal(target.length,148)
  assert.ok(target.every(r=>r.anime===true&&r.animeEvidence==='release'))
  for(const row of rows.filter(r=>labels.has(r.id))){
    assert.equal(row.type,labels.get(row.id),row.name)
    assert.notEqual(row.group,target[0].group)
    assert.ok(!row.anime)
  }
  assert.deepEqual([...analyzeSteps(data.reverse(),null,13)].flatMap(p=>p.rows).sort(compareRows),rows)
})

test('Indices de diffusion, mesures contradictoires et animation explicite',()=>{
  const {rows}=analyze([folder('a','Animés'),file('s','Ciel S01E01.VOSTFR.mkv','a'),
    {id:'f',name:'Dune (2021).4K.VF.mkv',media:{width:1280,height:720,duration:50}},
    folder('r','Nord (2020) (01-148)'),file('n','Nord - 01.mkv','r')])
  const r=Object.fromEntries(rows.map(row=>[row.id,row]))
  assert.equal(r.s.animeEvidence,'folder')
  assert.equal(r.s.subtitleLanguageHint,'Français')
  assert.equal(r.s.audioLanguageHint,undefined)
  assert.equal(r.f.title,'Dune')
  assert.equal(r.f.media.width,1280)
  assert.equal(r.f.audioLanguageHint,'Français')
  assert.equal(r.f.language,undefined)
  assert.deepEqual(r.f.indications.map(i=>i.value),['4K','VF'])
  assert.ok(!r.n.anime)
})

test('G13 G14 G15 · invités, tomes, chapitres et identifiants opaques',()=>{
  const {rows}=analyze([folder('a','AC/DC'),folder('b','Album','a'),folder('d','Disc 2','b'),
    file('x','01 - Rivage (feat. Nora).flac','d'),file('y','02 - Rivage Remix.mp3','d'),
    folder('book','Orbite'),folder('vol','Tome 03','book'),file('z','Chapitre 012.cbz','vol'),
    file('p','eabdf344-04bb-41da-93cf-a83be2d11b92 (2019).mkv'),file('v','Screenshot_20250102.mp4')])
  const r=Object.fromEntries(rows.map(row=>[row.id,row]))
  assert.deepEqual(r.x.artists,['AC/DC','Nora'])
  assert.equal(r.y.mix,'remix')
  assert.deepEqual([r.z.title,r.z.volume,r.z.chapter],['Orbite',3,12])
  assert.ok([r.p,r.v].every(row=>row.personal&&row.review&&row.type==='unknown'))
})

test('Dossier mixte · deux versions au même numéro ne deviennent pas certaines avec une série voisine',()=>{
  const files=['Nord S01E01.mkv','Nord S01E01 720p.mkv','Sud S01E01.mkv','Vidéo à classer.mkv'].map((name,i)=>file(String(i),name))
  const {rows}=analyze(files)
  assert.ok(rows.filter(r=>r.title==='Nord').every(r=>r.review))
  assert.equal(rows.find(r=>r.title==='Sud').review,false)
  assert.equal(rows.find(r=>r.id==='3').type,'unknown')
})

test('Une source pour plusieurs épisodes, sans ordre inversé ni expansion partielle',()=>{
  const scan=name=>analyze([file('x','Nord.'+name+'.mkv')]).rows[0]
  assert.deepEqual(scan('S01E01E02').episodes,[1,2])
  assert.deepEqual(scan('S01E01-E03').episodes,[1,2,3])
  assert.deepEqual(scan('S00E01E03').episodes,[1,3])
  assert.deepEqual(scan('2x03').episodes,[3])
  for(const bad of ['S01E01E01','S01E03E01','S01E01-E03E05','S01E01-E51','S01E01-S02E03','S01E01E99999','S01E01-E03-E05']){
    const row=scan(bad)
    assert.ok(row.review&&!row.episodes,bad)
  }
  const first=file('a','Nord.S01E01E02.mkv')
  const rows=analyze([first,file('b','Nord.S01E02.mkv')]).rows
  assert.ok(rows.every(r=>r.review))
  assert.equal(groupStats(rows).episodes,2)
  const reuse=new Map(analyze([first]).rows.map(row=>[row.id,row]))
  const changed=[...analyzeSteps([first,file('b','Nord.S01E02.mkv')],null,1,reuse)].flatMap(p=>p.rows)
  assert.equal(changed.length,2)
})

test('Événements locaux, dates ambiguës, leçons et contradiction de saison',()=>{
  const {rows}=analyze([folder('f','Vacances'),file('a','VID_20240229_120000.mp4','f'),
    file('b','IMG_0001.mp4','f'),file('c','12.06.2024.mp4'),file('d','13.06.2024.mp4'),
    file('e','podcast_2025_01_09.mp3'),folder('m','Module 1'),file('l','Leçon 07.mkv','m'),
    folder('s','Temporada 2'),file('bad','Nord.S01E02.mkv','s')])
  const r=Object.fromEntries(rows.map(row=>[row.id,row]))
  assert.equal(r.a.event,'Vacances')
  assert.equal(r.a.event,r.b.event)
  assert.notEqual(r.a.group,r.b.group)
  assert.equal(r.a.date,'2024-02-29')
  assert.ok(r.c.review&&!r.c.date)
  assert.equal(r.d.date,'2024-06-13')
  assert.equal(r.e.date,'2025-01-09')
  assert.deepEqual([r.l.module,r.l.lesson,r.l.season],[1,7,undefined])
  assert.ok(r.bad.review&&!r.bad.episodes)
})

test('RC43 · positions multiples et séparateur de multiplication',()=>{
  const read=name=>analyze([file('v','Aube.'+name+'.mkv')]).rows[0]
  for(const [name,episodes] of [['1x02x03',[2,3]],['1×02',[2]]]){
    const row=read(name)
    assert.deepEqual([row.type,row.title,row.season,row.episodes],['series','Aube',1,episodes])
  }
  for(const name of ['1920x1080','4K','1080p','1x03x02','1x02x02']){
    const row=read(name)
    assert.ok(row.review&&!row.episodes&&!row.absolute,name)
  }
})

test('RC43 · animation, résolution isolée et révision de diffusion',async()=>{
  const {automaticIdentity}=await import('../catalog-batch.js')
  const read=(name,dir='Orbite Saison 02')=>analyze([folder('a','Animés'),folder('d',dir,'a'),file('v',name+'.mkv','d')]).rows[0]
  for(const name of ['480','576','720','1080','4K','VID_20240229_120000']){
    const row=read(name)
    assert.ok(!row.episodes&&!row.absolute,name)
    assert.equal(automaticIdentity(row),undefined,name)
  }
  const first=read('01','Orbite S02 480p')
  assert.deepEqual([first.title,first.season,first.episodes],['Orbite',2,[1]])
  assert.equal(automaticIdentity(first),undefined)
  assert.equal(read('01','Orbite [480p]').title,'Orbite')
  const revised=read('Soleil - [12v2] - Nuit','Soleil')
  assert.deepEqual([revised.title,revised.absolute,revised.releaseRevision],['Soleil',12,2])
})

test('RC43 · une piste collée à l’artiste ne masque pas un conflit de tags',()=>{
  const [track]=analyze([file('a','01-Artiste - Chanson.mp3')]).rows
  assert.deepEqual([track.track,track.artist,track.title],[1,'Artiste','Chanson'])
  const [conflict]=analyze([{id:'b',name:'Artiste - Album - 03 - Titre.mp3',knownTags:{track:5}}]).rows
  assert.equal(conflict.review,true)
})
