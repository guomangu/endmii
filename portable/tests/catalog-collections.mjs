import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from '../catalog-engine.js'
import {projectPage} from '../catalog-page.js'
import {automaticIdentity} from '../catalog-batch.js'

function collection(name,paths){
  const files=[{id:'root',name,parent:'',folder:true}]
  for(const path of paths){
    let parent='root'
    const parts=path.split('/')
    for(const [i,name] of parts.entries()){
      const id=String(files.length)
      files.push({id,parent,name,folder:i<parts.length-1})
      parent=id
    }
  }
  const {rows,counts}=analyze(files)
  const sagas=projectPage(rows.map(r=>[r])).families.find(f=>f.id==='saga')?.groups||[]
  return {rows,sagas,counts}
}

for(const [name,label] of [
  ['[ Torrent9.cz ] Harry Potter Saga MULTI 1080p SubZero','Harry Potter'],
  ['[ Torrent911.cc ] The Hunger Games Integral (2012-2015) VF2-ENG','The Hunger Games'],
  ['[ www.Torrent9.Red ] Twilight La Saga Complete 2008-2012','Twilight'],
  ['[ www.Torrent9.EC ] Jurassic Park Quadrilogie 1080p','Jurassic Park'],
  ['[ Torrent911.io ] Pentalogie La planete des singes 1080p x264 ac3 mHDgz','La planete des singes'],
  ['Integrale Transformer 1080p X264 AC3-mHDgz','Transformer'],
  ['[ Torrent911.com ] Terminator Intégrale','Terminator'],
  ['[ OxTorrent.com ] Star.Wars.Hexalogie.1977-2005.MULTi.1080p.BluRay.x264-LOST','Star Wars'],
  ['james bond - intégrale des 26 films (1962 - 2015)','james bond'],
  ['The Pixar-Disney Animations Collection (1995-2024)','The Pixar-Disney Animations'],
  ['[ Torrent911.com ] Walt Disney - Intégrale de 95 Animations de 1937 à 2007 DVDRIP AVI MPEG FR Diablo','Walt Disney']
]){
  test('Collection locale · '+label,()=>{
    const {rows,sagas}=collection(name,['Zénith.2002.mkv','Aube.2001.mkv'])
    assert.equal(sagas.length,1)
    assert.equal(sagas[0].label.toLowerCase(),label.toLowerCase())
    assert.equal(sagas[0].local,true)
    assert.deepEqual(sagas[0].items.map(([r])=>r.title),['Aube','Zénith'])
    for(const row of rows){
      assert.equal(row.editorial,undefined)
      assert.equal(automaticIdentity(row)?.term,row.title)
    }
  })
}
for(const suffix of ['.mkv','/video.mkv']){
  test('Ordre local sans année ni preuve internet · '+suffix,()=>{
    const {rows,sagas}=collection('Marvel',['02 Thor'+suffix,'01 Iron Man'+suffix])
    assert.equal(sagas.length,1)
    assert.equal(sagas[0].label,'Marvel')
    assert.deepEqual(sagas[0].items.map(([r])=>r.title),['Iron Man','Thor'])
    for(const row of rows){
      assert.equal(row.year==null,true)
      assert.equal(automaticIdentity(row),undefined)
    }
  })
}
test('Aucune requête fondée sur un nom personnel ou un titre absent',()=>{
  const {rows}=collection('Marvel',['01 Famille (2001)/video.mkv','02 Vacances (2002)/video.mkv','video.mkv'])
  for(const row of rows) assert.equal(automaticIdentity(row),undefined)
  assert.ok(rows.every(r=>r.title!=='Marvel'))
})

test('Les captures numérotées restent personnelles dans une collection',()=>{
  const {rows}=collection('Exemple Collection',['01 - VID_20200101.mkv','02 - IMG_20220402 (2022).mp4'])
  for(const row of rows){
    assert.equal(row.personal,true)
    assert.equal(row.sagaHint,undefined)
    assert.equal(automaticIdentity(row),undefined)
  }
})

test('95 vidéos · distinguer un titre local, un film daté et un simple numéro',()=>{
  const folder='[ Torrent911.com ] Walt Disney - Intégrale de 95 Animations de 1937 à 2007 DVDRIP AVI MPEG FR Diablo'
  for(const style of ['number','date','only']){
    const paths=Array.from({length:95},(_,i)=>{
      const title=style==='only'?'':' - Aventure '+(i+1)
      const date=style==='date'?' ('+(1937+i%70)+')':''
      return String(i+1).padStart(2,'0')+title+date+'.avi'
    })
    const {rows,sagas}=collection(folder,paths)
    assert.equal(sagas[0].items.length,95)
    assert.equal(rows.filter(row=>row.review).length,style==='only'?95:0)
    assert.equal(rows.filter(row=>automaticIdentity(row)).length,style==='date'?95:0)
  }
})

for(const name of ['[ Torrent911.cc ] Aube.2011.MULTi.VFF.1080p.BluRay.x265.AC3-GROUP.mkv',
  'Aube.2011.1080p.WEB-DL.DDP5.1.H.264-SCENE.mkv']){
  test('Film daté · seul le titre nettoyé est admissible · '+name,()=>{
    const [row]=collection('Films',[name]).rows
    assert.deepEqual([row.type,row.title,row.year],['film','Aube',2011])
    assert.equal(automaticIdentity(row)?.term,'Aube')
  })
}

test('Un préfixe 007 fait partie du titre',()=>{
  const [row]=collection('Marvel',['007 Spectre (2015).mkv']).rows
  assert.equal(row.title,'007 Spectre')
  assert.equal(automaticIdentity(row)?.term,'007 Spectre')
})

test('Suffixes techniques · aucune fuite de capture, nom privé, numéro ou texte inconnu',()=>{
  const file=title=>'[ Torrent911.cc ] '+title+'.2011.MULTi.VFF.1080p.BluRay.x265.AC3-GROUP.mkv'
  const {rows}=collection('Films',[file('VID_20200101'),file('Vacances'),file('01'),'Aube.2011.1080p.Vacances.mkv'])
  assert.equal(rows.length,4)
  for(const row of rows) assert.equal(automaticIdentity(row),undefined,row.name)
  const [series]=collection('Séries',[file('Aube.S01E02')]).rows
  assert.equal(series.type,'series')
  assert.deepEqual(series.episodes,[2])
})

test('Films · les suffixes composés ne masquent ni le titre ni une mention inconnue',()=>{
  for(const suffix of ['MULTi.VFF.1080p.BluRay.x265.AC3.PROPER-BZBDR',
    'VFF-ENG.AC3.BluRay.1080p.x264.GHT','VF2-ENG.AC3.BluRay.1080p.x264.GHT',
    'MULTi.VFF-VFQ-VOA.AC3.1080p.HDLight.x264.GHT','FRENCH.DVDRiP',
    '1080p.WEB.EAC3.5.1.Atmos.H264-FRQC','1080p.Blu-Ray.H.264.AAC.5.1']){
    const [row]=collection('Films',['Aube.2011.'+suffix+'.mkv']).rows
    assert.deepEqual([row.type,row.year,automaticIdentity(row)?.term],['film',2011,'Aube'],suffix)
  }
  for(const suffix of ['1080p.x264-Private','1080p.x264.Vacances','VF2-SECRET.1080p','WEB.AAC']){
    const [row]=collection('Films',['Aube.2011.'+suffix+'.mkv']).rows
    assert.equal(automaticIdentity(row),undefined,suffix)
  }
})

test('RC43 · les volets conservent leur ordre sans polluer le titre soumis',()=>{
  const {rows,sagas}=collection('[ Torrent9.cz ] Harry Potter Saga MULTI 1080p SubZero',[
    "Harry Potter 1 A L'Ecole Des Sorciers 2001 1080P HDRiP MULTI VFF AC3 SUBFOCES X264-SubZero.mkv",
    'Harry Potter 2 Et La Chambre Des Secrets 2002 1080P HDRiP MULTI VFF AC3 SUBFORCES X264-SubZero.mkv'])
  assert.deepEqual(rows.sort((a,b)=>a.year-b.year).map(row=>[row.type,row.year,row.sagaHint?.rank,automaticIdentity(row)?.term]),[
    ['film',2001,1,"Harry Potter A L'Ecole Des Sorciers"],
    ['film',2002,2,'Harry Potter Et La Chambre Des Secrets']])
  assert.equal(sagas[0].items.length,2)
  assert.equal(collection('Exemple Saga',['Exemple 2 (2002).mkv']).rows[0].title,'Exemple 2')
})

test('RC43 · neuf intégrales, 140 fichiers synthétiques avec titres et années propres',()=>{
  for(const [folder,n,suffix] of [
    ['Resident.Evil.Collection',5,'MULTi.VFF.1080p.BluRay.x265.AC3.PROPER-BZBDR'],
    ['Star.Wars.Hexalogie.1977-2005',6,'MULTi.1080p.BluRay.x264-LOST'],
    ['The Ultimate Matrix Collection (1999-2003)',4,'VFF-ENG AC3 BluRay 1080p x264.GHT'],
    ['Harry Potter Saga',8,'MULTI 1080p SubZero'],
    ['The Hunger Games Integral (2012-2015)',4,'VF2-ENG AC3 BluRay 1080p x264.GHT'],
    ['Fast and Furious Integrale',9,'FRENCH DVDRiP'],
    ['Terminator Intégrale',6,''],
    ['Walt Disney - Intégrale de 95 Animations de 1937 à 2007',95,'DVDRIP AVI MPEG FR Diablo'],
    ['La Momie Trilogie',3,'1080p x264 ac3 mHDgz']
  ]){
    const paths=Array.from({length:n},(_,i)=>'Aventure '+(i+1)+' ('+(1937+i%70)+')'+(suffix?' '+suffix:'')+'.avi')
    const {rows,sagas}=collection('[ Exemple.com ] '+folder+' '+suffix,paths)
    assert.equal(rows.length,n)
    assert.equal(sagas[0]?.items.length,n,folder)
    for(const row of rows) assert.equal(automaticIdentity(row)?.term,row.name.split(' (')[0],row.name)
  }
})
test('RC43 · date en préfixe et titres locaux sans année',()=>{
  const {rows}=collection('Orbite Collection',['01 - 1937 - Aube.avi','[1977] Horizon.mkv','[003] Soleil (1981).mkv','1. La nuit.avi','Le matin.avi','sample.avi','VID_20201212.mp4'])
  const byName=new Map(rows.map(row=>[row.title,row]))
  for(const [name,year] of [['Aube',1937],['Horizon',1977],['Soleil',1981]]){
    assert.equal(byName.get(name)?.year,year)
    assert.equal(automaticIdentity(byName.get(name)).term,name)
  }
  for(const name of ['La nuit','Le matin']){
    assert.equal(byName.get(name)?.type,'film')
    assert.equal(automaticIdentity(byName.get(name)),undefined)
  }
  assert.equal(rows.filter(row=>automaticIdentity(row)).length,3)
})

test('Bond · deux MKV datés, doublons NFO et affiche',()=>{
  const {rows,counts}=collection('james bond - intégrale des 26 films (1962 - 2015)',[
    '1985 A View To A Kill MULTI 1080p BluRay x265 AC3-Dam.mkv',
    '1985 a view to a kill multi 1080p bluray x265 ac3-dam.nfo',
    '1985 A View To A Kill MULTI 1080p BluRay x265 AC3-Dam.nfo',
    '1987 the living daylights multi 1080p bluray x265 ac3-dam-poster.jpg',
    '1987 The Living Daylights MULTI 1080p BluRay x265 AC3-Dam.mkv',
    '1987 the living daylights multi 1080p bluray x265 ac3-dam.nfo'
  ])
  assert.equal(counts.auxiliary,4)
  assert.equal(counts.classified,2)
  assert.deepEqual(rows.map(r=>[automaticIdentity(r)?.term,r.year,r.sagaHint?.label]),[
    ['A View To A Kill',1985,'james bond'],['The Living Daylights',1987,'james bond']])
})

test('Collections synthétiques · tailles réelles et formats mixtes',()=>{
  for(const [folder,n,start] of [['The Pixar-Disney Animations Collection (1995-2024)',28,1995],
    ['james bond - intégrale des 26 films (1962 - 2015)',26,1962]]){
    const paths=Array.from({length:n},(_,i)=>{
      const year=start+i,title='Aventure '+(i+1)
      return [year+' '+title+' MULTI 1080p BluRay x265 AC3-Dam',
        year+' '+title+' (1080p BluRay x265 HEVC 10bit AAC 5.1 Tigole)',
        title+' ('+year+') [1080p] [BluRay] [5.1] [YTS.MX]',
        year+' - '+title+' ('+year+')'][i%4]+'.mkv'
    })
    const {rows,counts}=collection(folder,paths)
    assert.equal(counts.classified,n)
    for(const row of rows) assert.equal(automaticIdentity(row)?.term,'Aventure '+(row.year-start+1),row.name)
  }
  const {rows}=collection('The Pixar-Disney Animations Collection (1995-2024)',[
    '1995 - Toy Story/video.mkv','Toy Story 2 (1999) (1080p BluRay x265)/video.mkv'])
  assert.deepEqual(rows.slice().sort((a,b)=>a.year-b.year).map(r=>[r.title,r.year,automaticIdentity(r)]),[['Toy Story',1995,undefined],['Toy Story 2',1999,undefined]])
})

test('Années en double · conflit, répétition et titre commençant par une année',()=>{
  const {rows}=collection('Cinéma Collection',[
    '1995 - Toy Story (1996).mkv','1995 Toy Story (1995) 1080p BluRay x265.mkv',
    '2001 A Space Odyssey (1968).mkv','1995 - Toy Story AC3-Dam.mkv'])
  assert.deepEqual(rows.map(row=>automaticIdentity(row)?.term).filter(Boolean).sort(),['2001 A Space Odyssey','Toy Story'])
})

test('Année initiale · Movie dans un titre et vidéos personnelles',()=>{
  const {rows}=collection('Cinéma Collection',[
    '2013 Scary Movie 5 MULTI 1080p BluRay x265 AC3-Dam.mkv',
    '2014_The_Lego_Movie_1080p_BluRay_x265.mkv',
    '2013 Movie 5 1080p BluRay x265.mkv','2013 Home Movie 1080p BluRay x265.mkv',
    '2013 My Movie 1080p BluRay x265.mkv'])
  const matches=rows.filter(row=>automaticIdentity(row)).map(row=>[row.year,automaticIdentity(row).term]).sort()
  assert.deepEqual(matches,[[2013,'Scary Movie 5'],[2014,'The Lego Movie']])
})

test('RC45 · les dimensions ne font pas partie du titre Pixar',()=>{
  const {rows,counts}=collection('The Pixar-Disney Animations Collection (1995-2024)',[
    '2022.Turning.Red.1920x1036.BDRip.x264.DTS-HD.MA.mkv',
    '2022.Turning.Red.1920x1036.BDRip.x264.DTS-HD.MA.nfo',
    '2023.Elemental.1920x1036.BDRip.x264.DTS-HD.MA-poster.jpg',
    '2023.Elemental.1920x1036.BDRip.x264.DTS-HD.MA.mkv',
    '2023.Elemental.1920x1036.BDRip.x264.DTS-HD.MA.nfo',
    '2024.Inside.Out.2.1920x804.BDRip.x264.DTS-HD.MA-poster.jpg'])
  assert.equal(counts.auxiliary,4)
  assert.deepEqual(rows.map(r=>[r.year,automaticIdentity(r)?.term]).sort(),[[2022,'Turning Red'],[2023,'Elemental']])
  const [sequel]=collection('Animation Collection',['2024.Inside.Out.2.1920x804.BDRip.x264.DTS-HD.MA.mkv']).rows
  assert.equal(automaticIdentity(sequel)?.term,'Inside Out 2')
})

test('RC45 · 95 animations datées numérotées sur trois chiffres',()=>{
  const folder='[ Torrent911.com ] Walt Disney - Intégrale de 95 Animations de 1937 à 2007 DVDRIP AVI MPEG FR Diablo'
  const {rows,counts}=collection(folder,Array.from({length:95},(_,i)=>
    String(i+1).padStart(3,'0')+'.'+(1937+i%71)+'.Aventure.'+(i+1)+'.DVDRIP.AVI.MPEG.FR.Diablo.avi'))
  assert.equal(counts.classified,95)
  for(const row of rows) assert.equal(automaticIdentity(row)?.term,'Aventure '+row.sagaHint?.rank,row.name)
})

test('RC45 · One Pace, chapitres distincts des numéros locaux par arc',async()=>{
  const {queue}=await import('../catalog-views.js')
  const files=['Animes','One_Piece_Kai','One Piece Kai'].map((name,i)=>({name,id:String(i+1),parent:i?String(i):'',folder:true}))
  const stem='[One Pace][801-803] Zou 01 [720p][E70913D9]'
  const names=[stem+'.mkv',stem+'.nfo',stem+'-poster.jpg','[One Pace][804-805] Zou 02 [720p][12345678].mkv',
    '[One Pace][900-902] Autre Arc 01 [1080p][AABBCCDD].mkv']
  const {rows,counts}=analyze([...files,...names.map((name,i)=>({id:'v'+i,parent:'3',name}))])
  assert.equal(counts.auxiliary,2)
  assert.equal(counts.classified,3)
  assert.equal(new Set(rows.map(r=>r.group)).size,1)
  assert.equal(queue([rows]).length,3)
  assert.deepEqual(rows.map(r=>[r.arc,r.absolute,r.sourceChapters]),[['Zou',1,[801,803]],['Zou',2,[804,805]],['Autre Arc',1,[900,902]]])
  for(const row of rows){
    assert.equal(row.title,'One Piece Kai')
    assert.ok(row.anime&&row.type==='series')
    assert.equal(row.episodes,undefined)
    assert.equal(automaticIdentity(row),undefined)
  }
})
