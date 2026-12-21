import test from 'node:test'
import assert from 'node:assert/strict'
import {scanSummary,transferSummary,failureSummary} from '../catalog-summary.js'

test('Le bilan distingue dossiers, saisons partagées, annexes et fichiers sans identité',()=>{
  const folders=['root','s1','s2','empty','sample.trickplay','private','inner','bonus']
  const index=new Map(folders.map(id=>[id,{id,name:id,folder:true,parent:id==='root'?'':id==='inner'?'s1':'root'}]))
  const rows=['inner','s2','private','bonus','s1',''].map((parent,i)=>({
    parent,type:i===3?'bonus':i===4?'unknown':'series',id:'f'+i,name:'f'+i+'.mkv',group:'one',title:'Aube'
  }))
  for(const row of rows) index.set(row.id,row)
  const result=scanSummary(rows,index,['root'],file=>file.id!=='private',true)
  assert.deepEqual([result.files,result.works,result.series,result.unknown,result.bonus],[4,1,1,1,1])
  assert.deepEqual([...result.folders.keys()],['s1','s2','empty','sample.trickplay','bonus'])
  assert.deepEqual([...result.folders.values()].map(part=>part.files),[2,1,0,0,1])
})

test('Transferts sépare les recherches des œuvres locales et des associations',()=>{
  const text=transferSummary({phase:'done',works:36,processed:7,total:7,sent:7,hits:2,matched:2})
  assert.equal(text,'36 œuvres en local · Recherches en ligne 7 / 7 · 7 requêtes API · 2 réponses en cache · 2 associations')
  assert.match(transferSummary({phase:'done',works:36,total:0}),/^36 œuvres en local · Aucune recherche en ligne/)
})

test('Le bilan déduplique les versions et conserve les épisodes doubles et absolus',()=>{
  const rows=[[1,2],[2],[]].map((episodes,n)=>({id:String(n),type:'series',group:'g',season:1,absolute:2,episodes}))
  const result=scanSummary(rows,new Map(rows.map(row=>[row.id,row])),null,()=>true)
  assert.deepEqual([result.files,result.works,result.episodes],[3,1,3])
})

import {progressState} from '../catalog-summary.js'
test('La dernière recherche, un report ou une ancienne tentative ne clôturent pas une analyse',()=>{
  const base={runId:'a',attempt:2,sequence:3,processed:3,total:3,phase:'enrich'}
  assert.match(progressState(base).summary,/3 \/ 3 recherches/)
  for(const phase of ['sync','inventory','enrich','publish','project','present','waiting','partial','paused','cancelled','failed','received'])
    assert.equal(progressState({...base,phase}).complete,false,phase)
  const done={...base,phase:'done',sequence:4}
  assert.equal(progressState(done,base).complete,true)
  assert.equal(progressState({...done,errors:1}).complete,false)
  assert.equal(progressState({...done,attempt:1},base),null)
  assert.equal(progressState({...done,sequence:2},base),null)
  for(const phase of ['cancelled','failed','paused','partial','received','done']){
    const retired={...base,phase}
    assert.equal(progressState(done,retired),null)
    assert.equal(progressState({...base,sequence:1,attempt:3},retired).active,true)
  }
  for(const key of ['blocked','remaining','pending','deferred'])
    assert.equal(progressState({...done,[key]:1}).complete,false)
})

test('Les reports ne gonflent pas les erreurs et les causes restent anonymes',()=>{
  const stats={phase:'done',works:65,processed:51,total:51,errors:1,deferred:45,
    failures:{tvmaze:{network:1,body:'Titre privé'},wikidata:{limit:-1,invalid:'secret'},secret:{network:45}}}
  assert.equal(failureSummary(stats),'TVmaze — réseau indisponible (1)')
  assert.equal(transferSummary(stats),'65 œuvres en local · Recherches en ligne 51 / 51 · 0 association · 1 erreur · TVmaze — réseau indisponible (1)')
  assert.equal(failureSummary({failures:{wikidata:{budget:2,denied:1}}}),
    'Wikidata — quota local atteint (2), accès refusé (1)')
  assert.equal(failureSummary({failures:{wikidata:{taskBudget:1}}}),'Wikidata — quota de l’analyse atteint (1)')
  assert.equal(failureSummary({}), '')
})

test('Les quotas locaux restent distincts des erreurs de requête',()=>{
  const stats={phase:'done',works:65,processed:51,total:51,errors:45,failures:{tvmaze:{groupBudget:45}}}
  assert.doesNotMatch(transferSummary(stats),/erreur/)
  assert.match(transferSummary(stats),/quota par œuvre atteint .*45/)
  assert.match(transferSummary({...stats,errors:46,failures:{...stats.failures,wikidata:{network:1}}}),/1 erreur ·/)
  assert.match(transferSummary({...stats,errors:1,cachedBlocks:45,failures:{...stats.failures,wikidata:{network:1}}}),/1 erreur ·/)
})

test('Budget glissant local et éventuelle limite du fournisseur restent distincts',()=>{
  const stats={phase:'done',works:5,total:5,processed:1,errors:0,deferred:5,dailyBudget:true,failures:{local:{dailyBudget:5}}}
  assert.equal(transferSummary(stats),'5 œuvres en local · 0 requête API · 0 association · Budget local sur 24 h atteint')
  assert.equal(failureSummary({failures:{wikidata:{dailyBudget:1}}}),'Budget local sur 24 h atteint')
  stats.failures.wikidata={limit:1}
  assert.match(transferSummary({...stats,sent:1,errors:1}),/1 requête API · 0 association · 1 erreur · Budget local sur 24 h atteint · Wikidata — limite du fournisseur/)
})

test('L’arrêt conserve les fiches enregistrées',()=>{
  const state=progressState({phase:'cancelled'})
  assert.equal(state.label,'Analyse arrêtée · fiches enregistrées conservées')
  assert.equal(state.active,false)
})
