import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze,analyzeSteps} from '../catalog-engine.js'

const folder=(name,parent='')=>({id:name,name,parent,folder:true})
const file=(name,parent='')=>({id:name,name:name+'.mkv',parent})
const rowsOf=entries=>Object.fromEntries(analyze(entries).rows.map(r=>[r.id,r]))

test('Un arc conserve titre, version et année en présence de tirets Unicode',()=>{
  const arc='01: Départ'
  const root='Soleil (2017)'
  const names=['[Groupe] Soleil‐12v2‐Nuit','Soleil_13_Jour','Soleil.14.Matin.1080p','Soleil E15']
  const rows=analyze([folder('Animés'),folder(root,'Animés'),folder(arc,root),...names.map(n=>file(n,arc))]).rows
  assert.deepEqual(rows.map(r=>r.absolute),[12,13,14,15])
  assert.equal(rows[0].releaseRevision,2)
  assert.equal(rows[0].episodeTitle,'Nuit')
  assert.ok(rows.every(r=>r.year===2017&&r.title==='Soleil'&&r.arc==='Départ'))
})

test('Un groupe daté avec plage conserve les titres et rejette les contradictions',()=>{
  const root='[Studio] Lune (2018) [01-12] VF VOSTFR [1080p]'
  const proper='[Studio] Lune (2018) - 02 - Étoile VF VOSTFR [1080p]'
  const entries=[folder(root),file(proper,root),file('Lune (2016) - 03',root),file('Lune - 13',root)]
  const r=rowsOf(entries)
  assert.equal(r[proper].episodeTitle,'Étoile')
  assert.deepEqual(r[proper].expectedRange,[1,12])
  assert.equal(r['Lune (2016) - 03'].review,true)
  assert.equal(r['Lune - 13'].review,true)
})

test('Une plage et deux voisins sont requis pour interpréter le nombre 720',()=>{
  const root='Altitude (2020) (01-999)'
  const sources=[folder(root),file('719',root),file('720',root)]
  assert.ok(rowsOf(sources)['720'].review)
  sources.push(file('721',root))
  assert.equal(rowsOf(sources)['720'].absolute,720)
  assert.ok(rowsOf([folder('Animés'),folder('Altitude','Animés'),file('720','Altitude')])['720'].review)
})

test('Durées de la même édition, sans vote du candidat, et invalidation incrémentale',()=>{
  const episode=(n,duration,width=1280)=>({...file('Nuit.S01E0'+n),media:{duration,width,height:720}})
  const entries=[episode(1,1430),episode(2,1440),episode(3,1420),episode(4,1400),episode(5,2860),episode(6,1400,1920)]
  const before=rowsOf(entries)
  assert.equal(before['Nuit.S01E05'].warnings,undefined)
  const reuse=new Map(Object.entries(before))
  entries.push(episode(7,1430))
  const pages=Array.from(analyzeSteps(entries,null,2,reuse))
  const changed=pages.flatMap(p=>p.rows)
  assert.deepEqual(changed.find(r=>r.id==='Nuit.S01E05').warnings,['Épisode double possible'])
  assert.equal(changed.length,2)
  assert.deepEqual(rowsOf([episode(8,20)])['Nuit.S01E08'].warnings,['Extrait possible'])
})

test('Une suite nue exige un contexte et perd son affectation en présence de concurrents',()=>{
  const entries=[folder('Animés'),folder('Lune','Animés'),...['167','168','169'].map(n=>file(n,'Lune'))]
  const before=rowsOf(entries)
  assert.ok(Object.values(before).every(r=>r.sequence&&r.title==='Lune'))
  entries.push(file('Autre - 123 - Début','Lune'))
  const changes=Array.from(analyzeSteps(entries,null,1,new Map(Object.entries(before)))).flatMap(p=>p.rows)
  assert.equal(changes.filter(r=>r.review).length,4)
})

test('Un nom MIME sans extension conserve le dernier marqueur et les conflits restent visibles',()=>{
  const entries=[{id:'mime',name:'[Team] Rêve.S01E02',mime:'video/mp4'},
    {id:'conflict',name:'Rêve.S01E03.mkv',mime:'audio/mpeg'}]
  const rows=rowsOf(entries)
  assert.deepEqual(rows.mime.episodes,[2])
  assert.equal(rows.mime.title,'Rêve')
  assert.ok(rows.conflict.review)
})

test('Les dossiers de genres ne créent aucun album, les tags explicites restent prioritaires',()=>{
  const entries=[folder('Rap'),{id:'one',name:'A - Nuit.mp3',parent:'Rap'},
    {id:'two',name:'02 - B - Jour.aiff',parent:'Rap'},
    {id:'tag',name:'03 - A - Midi.flac',parent:'Rap',knownTags:{albumArtist:'A',album:'Horizon'}}]
  const {one,two,tag}=rowsOf(entries)
  assert.deepEqual([one.artist,two.artist,two.title,two.track,two.genre],['A','B','Jour',2,'Rap'])
  assert.ok(!one.album&&!two.album)
  assert.notEqual(one.group,two.group)
  assert.equal(tag.album,'Horizon')
})

test('36 dossiers animés gardent leurs titres et leurs sources même avec un épisode isolé',()=>{
  const entries=[folder('Animés')]
  for(let i=0;i<36;i++){
    const title='Aurore '+String.fromCharCode(65+i%26)+(i<26?' nord':' sud')
    const root=title+(i%3===0?' - iNTEGRALE (2010) MULTi 1080p 10bits':i%3===1?' (s2)':'')
    const name=i<7?title+' - 01 - Début':i%2?'01':'[Studio] 01 [720p]'
    entries.push(folder(root,'Animés'),{...file(name,root),id:String(i)})
  }
  const {rows}=analyze(entries,['Animés'])
  assert.equal(rows.length,36)
  assert.equal(new Set(rows.map(r=>r.group)).size,36)
  assert.ok(rows.every(r=>r.anime&&r.type==='series'&&r.title.startsWith('Aurore ')))
  assert.ok(rows.filter(r=>+r.id>=7).every(r=>r.folderOnly))
  assert.ok(rows.some(r=>r.review))
})

test('Les dossiers saisonniers partagent une œuvre et distinguent les adaptations et les collections',()=>{
  const dirs=['Orbite (s1)','Orbite - Saison 02','Orbite Saison 1 720p (2003)','Atlas (1995-2015) - 4 movies, 2 complete series, 4 ovas','Vidéos']
  const entries=[folder('Animes'),...dirs.flatMap((name,i)=>[folder(name,'Animes'),{...file('01',name),id:String(i)}])]
  const [a,b,c,d,e]=analyze(entries).rows.sort((x,y)=>x.id-y.id)
  assert.equal(a.group,b.group)
  assert.deepEqual([a.season,b.season,c.season,c.year],[1,2,1,2003])
  assert.notEqual(c.group,a.group)
  assert.equal(d.type,'unknown')
  assert.equal(e.type,'unknown')
})

test('Un dossier technique ou un coffret mixte ne valide pas une séquence nue',()=>{
  for(const name of ['Orbite.trickplay','Univers - 4 movies, 2 complete series, 4 ovas']){
    const entries=[folder('Animes'),folder(name,'Animes'),...['01','02','03'].map(n=>file(n,name))]
    assert.ok(analyze(entries).rows.every(r=>r.type==='unknown'))
  }
})

test('Le nom intégral de diffusion répété précède le numéro, la contradiction de saison reste locale',()=>{
  const name='Astres - Saison 02 (2005) MULTi 1080p x265'
  const entries=[folder('Animés'),folder(name,'Animés'),folder('Saison 1',name),
    file(name+' - 01',name),file('02','Saison 1'),file('03','Saison 1')]
  const rows=analyze(entries).rows
  assert.equal(new Set(rows.map(r=>r.group)).size,3)
  const first=rows.find(r=>!r.review)
  assert.deepEqual([first.title,first.season,first.episodes,first.year],['Astres',2,[1],2005])
  assert.equal(rows.filter(r=>r.review&&!r.season&&!r.episodes).length,2)
})

test('Variantes de bibliothèque et série explicite hors collection',()=>{
  for(const name of ['Animes','Animés','Anime','Animation japonaise','Anime VF']){
    const [row]=analyze([folder(name),folder('Aurore',name),file('01','Aurore')]).rows
    assert.ok(row.anime&&row.title==='Aurore'&&row.review)
  }
  const [named]=analyze([folder('Mes programmes'),file('Aurore.S01E02','Mes programmes')]).rows
  assert.equal(named.title,'Aurore')
  assert.equal(named.type,'series')
})

test('Le crédit de diffusion ne devient pas un titre d’épisode',()=>{
  const files=['[Studio] Aurore 01v2 vostfr HD.Test@example.invalid','Aurore - 02 - Le retour HD.Test@example.invalid','Aurore - 03 - Le monde en HD']
  const rows=analyze([folder('Animes'),folder('Aurore','Animes'),...files.map(name=>file(name,'Aurore'))]).rows
  assert.deepEqual(rows.map(r=>r.absolute),[1,2,3])
  assert.equal(rows[0].releaseRevision,2)
  assert.deepEqual(rows.map(r=>r.episodeTitle),[undefined,'Le retour','Le monde en HD'])
})

test('Une série pour les dossiers de diffusion par épisode et saison, adaptations distinctes',()=>{
  const entries=[folder('Séries'),folder('Inside No. 9','Séries')]
  for(const season of [1,2,3]){
    const pack='Inside.No.9.S0'+season+'.FRENCH.1080p.WEB-DL'
    entries.push(folder(pack,'Inside No. 9'))
    for(let i=1;i<=6;i++){
      const label='Inside.No.9.S0'+season+'E0'+i+'.MULTi.1080p.WEB-DL.x264'
      entries.push(folder(label,pack),{...file(label,label),id:'source'+label})
    }
  }
  const rows=analyze(entries).rows
  assert.equal(rows.length,18)
  assert.equal(new Set(rows.map(r=>r.group)).size,1)
  assert.ok(rows.every(r=>r.title==='Inside No 9'&&r.seriesRoot==='Inside No. 9'))
  const adaptations=analyze([folder('Séries'),...[2013,2020].flatMap(year=>{
    const dir='Utopia ('+year+')'
    return [folder(dir,'Séries'),{...file('Utopia.S01E01',dir),id:String(year)}]
  })]).rows
  assert.notEqual(adaptations[0].group,adaptations[1].group)
})

test('Fullmetal Alchemist · deux saisons par série, sans confondre Brotherhood',()=>{
  const titles=['Fullmetal Alchemist','Fullmetal Alchemist Brotherhood']
  const entries=[folder('Animes')]
  for(const title of titles){
    entries.push(folder(title,'Animes'))
    for(const season of [1,2]){
      const id=title+'/'+season
      entries.push({name:'Saison '+season,id,parent:title,folder:true})
      for(const episode of [1,2]) entries.push(file(title+'.S0'+season+'E0'+episode+'.1080p',id))
    }
  }
  const {rows}=analyze(entries)
  const groups=titles.map(title=>{
    const series=rows.filter(row=>row.type==='series'&&row.title===title)
    assert.deepEqual(series.map(row=>row.season).sort(),[1,1,2,2])
    assert.equal(new Set(series.map(row=>row.group)).size,1)
    return series[0].group
  })
  assert.notEqual(groups[0],groups[1])
})
