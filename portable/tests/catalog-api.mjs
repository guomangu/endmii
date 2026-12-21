import test from 'node:test'
import assert from 'node:assert/strict'
import {matchesFacets,requestPlan,settings} from '../catalog-plan.js'
import {entityDetails,seriesDetails} from '../catalog-editorial.js'
import {providerMatrix} from '../catalog-additional.js'
import {linkWork,memberships} from '../catalog-relations.js'

const enabled=settings({enabled:true,profile:'standard',providers:['tvmaze','wikidata'],limits:{group:2}})
function plan(groups,config=enabled,permit=()=>true){
  const iterator=requestPlan(groups,config,permit)
  let result
  do{result=iterator.next()}while(!result.done)
  return result.value
}

// MEDIA_API.md controlled model, not an HTTP measurement. Each work has a
// stable identity, two successful calls and a complete reusable response.
function corpus(type,count,start=0){
  return Array.from({length:count},(_,i)=>{
    const group=type+'-'+(i+start)
    return Array.from({length:type==='series'?50:12},(_,n)=>({
      id:group+'-'+n,type,group,title:group,album:group,parent:'folder-'+group
    }))
  })
}
test('A02–A04 · 11 000 fichiers, 600 groupes, trois sélections puis reprise, déplacement et ajouts',()=>{
  const groups=[...corpus('series',100),...corpus('music',500)]
  const {files,eligible,providers}=plan(groups)
  assert.deepEqual([files,eligible,...providers.values()],[11000,600,100,500])
  const prior=new Map()
  function simulate(input){
    const missing=input.filter(group=>!prior.has(group[0].group))
    const tasks=[]
    const size=Math.floor(enabled.limits.task/enabled.limits.group)
    for(let i=0;i<missing.length;i+=size){
      const selection=missing.slice(i,i+size)
      const result=plan(selection)
      assert.equal(result.eligible,selection.length)
      tasks.push(result.limit)
      for(const rows of selection) prior.set(rows[0].group,{id:prior.size+1})
    }
    const hydrated=input.map(rows=>rows.map(row=>({...row,editorial:prior.get(row.group)})))
    assert.equal(plan(hydrated).local,input.length)
    assert.equal(plan(hydrated).limit,0)
    return tasks
  }
  const tasks=simulate(groups)
  assert.deepEqual(tasks,[500,500,200])
  const departures=tasks.reduce((a,b)=>a+b,0)
  assert.equal(departures,1200)
  assert.equal((100*(1-departures/files)).toFixed(2),'89.09')
  assert.deepEqual(simulate(groups),[])
  const moved=groups.slice(100,140).map(rows=>rows.map(row=>({...row,parent:'new-'+row.parent})))
  assert.deepEqual(simulate(moved),[])
  assert.deepEqual(simulate([...moved,...corpus('music',5,500)]),[10])
})

test('A01/A11/A17 · confidentialité, ambiguïtés et fournisseurs restreints',()=>{
  const [series]=corpus('series',1)
  assert.equal(plan([series],settings()).limit,0)
  assert.equal(plan([series],enabled,()=>false).limit,0)
  const blocked=plan([[{...series[0],review:true}],[{type:'unknown'}],[{...series[0],pinned:true}]])
  assert.deepEqual([blocked.eligible,blocked.limit],[0,0])
  const available=providerMatrix.filter(p=>p.enabled).map(p=>p.id)
  assert.deepEqual(settings({enabled:true,providers:['anilist','itunes','coverart']},available).providers,['itunes','coverart'])
  assert.equal(plan([series],settings({enabled:true,providers:['itunes','coverart']},available)).limit,0)
})

test('A05 · une piste commune à deux éditions conserve son choix manuel',()=>{
  const original={id:'a',group:'first',type:'music',album:'Nuit',manual:true,edition:'1990',editorial:{id:'Q1'}}
  const second={...original,id:'b',group:'second',edition:'2020',editorial:{id:'Q2'}}
  const linked=linkWork(original,second,{additional:true})
  assert.deepEqual(memberships(linked),[{group:'first',edition:'1990'},{group:'second',edition:'2020'}])
  assert.deepEqual(linked.editorial,{id:'Q1'})
  assert.deepEqual(second.editorial,{id:'Q2'})
})

test('A06 · une même version doit satisfaire langue technique et résolution mesurée',()=>{
  const row={editorial:{language:'French'},indications:[{value:'2160p'}]}
  const terms=[['language',['fr']],['quality',['4K']]]
  const versions=[{media:{width:3840},language:'en'},{media:{width:1920},language:'fra'}]
  assert.equal(versions.some(file=>matchesFacets(row,file,terms)),false)
  assert.ok(matchesFacets(row,{media:{width:3840},languages:['français']},terms))
  assert.ok(matchesFacets(row,versions[0],[['original',['fr']]]))
  assert.ok(matchesFacets(row,{},[['quality',['?']]]))
})

test('A07/A15/A16 · réextraction locale et liste partielle sans épisodes inventés',()=>{
  const stored={id:1,name:'Nord',genres:['Drame',null],_embedded:{episodes:[
    {season:1,number:1,name:'Un'},null,{season:1,number:3,name:'Trois'}]}}
  const details=seriesDetails(structuredClone(stored))
  assert.deepEqual(details.genres,['Drame'])
  assert.deepEqual(details.episodes.map(e=>e.number),[1,3])
  assert.equal(details.episodes.find(e=>e.number===2),undefined)
  const labels={fr:{value:'La nuit'},en:{value:'Night'}}
  assert.equal(entityDetails({id:'Q42',labels}).name,'La nuit')
})

test('A18 · la planification rend la main sur un groupe de 100 000 sources',()=>{
  const row={type:'series',title:'Nord'}
  const it=requestPlan([Array(100000).fill(row)],enabled,()=>true)
  let steps=0,result
  while(!(result=it.next()).done) steps++
  assert.ok(steps>=100)
  assert.deepEqual([result.value.files,result.value.eligible,result.value.limit],[100000,1,2])
})

test('G23 · valeurs secondaires conservées pour les facettes et les anciens lecteurs',()=>{
  const record=id=>({id,labels:{fr:{value:'Nom '+id}}})
  const claims={}
  for(const key of ['P57','P136','P495','P364','P179','P175']){
    claims[key]=(key==='P136'?['Q2','Q3','Q4']:['Q2','Q3']).map(id=>({mainsnak:{datavalue:{value:{id}}}}))
  }
  const editorial=entityDetails({...record('Q1'),claims},{Q2:record('Q2'),Q3:record('Q3'),Q4:record('Q4')})
  for(const key of ['directors','countries','languages','artists','sagas'])
    assert.deepEqual(editorial[key],['Nom Q2','Nom Q3'])
  assert.equal(editorial.country,'Nom Q2')
  assert.ok(matchesFacets({editorial},{},[['country',['Nom Q3']],['original',['Nom Q3']],['genre',['Nom Q4']]]))
})

test('Wikidata · classes attestées, inconnues, contradictoires et obsolètes',()=>{
  const read=(...ids)=>entityDetails({id:'Q42',labels:{mul:{value:'Exemple'}},claims:{P31:[
    ...ids.map(id=>({mainsnak:{datavalue:{value:{id}}}})),
    {rank:'deprecated',mainsnak:{datavalue:{value:{id:'Q5'}}}}]}}).verifiedType
  assert.equal(read('Q11424'),'film')
  assert.equal(read('Q482994','Q208569'),'music')
  assert.equal(read('Q5398426'),'series')
  assert.equal(read('Q5'),'other')
  assert.equal(read('Q11424','Q5398426'),'conflict')
  assert.equal(read('Q123'),undefined)
})

test('Une piste exige le bon disque, une position explicite et un titre local concordant',async()=>{
  const {projectEditorial}=await import('../catalog-editorial.js')
  const claim={mainsnak:{datavalue:{value:{id:'Q22'}}},qualifiers:{P1545:[{datavalue:{value:'2-3'}}]}}
  const item={provider:'Wikidata',...entityDetails({id:'Q11',labels:{fr:{value:'Album'}},claims:{P658:[claim]}},
    {Q22:{labels:{fr:{value:'Ciel'}}}})}
  const source={type:'music',track:3,disc:2,edition:'Longue',knownTags:{title:'Ciel'}}
  const [yes,no,other]=projectEditorial([source,{...source,disc:1},{...source,knownTags:{title:'Autre'}}],item)
  assert.deepEqual(yes.editorial.sourceTrack,{id:'Q22',parent:'Q11',disc:2,number:3,title:'Ciel',edition:'Longue'})
  assert.equal(no.editorial.sourceTrack,undefined)
  assert.equal(other.editorial.sourceTrack,undefined)
  assert.equal(projectEditorial([source],{...item,trackDetails:[...item.trackDetails,...item.trackDetails]})[0].editorial.sourceTrack,undefined)
})

test('S09–10 · P179 non traduit et P1545 par appartenance, ambiguïtés sans rang forcé',()=>{
  const membership=(id,...values)=>({mainsnak:{datavalue:{value:{id}}},
    qualifiers:{P1545:values.map(value=>({datavalue:{value}}))}})
  const details=entityDetails({id:'Q1',labels:{fr:{value:'Film'}},claims:{P179:[
    membership('Q2'),membership('Q3','2'),membership('Q4','1','2'),membership('Q5','II'),
    {...membership('Q6','3'),rank:'deprecated'}]}},{Q3:{labels:{fr:{value:'Les Astres'}},descriptions:{fr:{value:'Cycle de films'}}}})
  assert.deepEqual(details.sagaRelations,[{id:'Q2'},{id:'Q3',label:'Les Astres',summary:'Cycle de films',language:'fr',rank:2},
    {id:'Q4',rawRanks:['1','2']},{id:'Q5',rawRanks:['II']}])
})

test('Un crédit gagne sa biographie, les autres rôles et les homonymes restent distincts',async()=>{
  const {mergeFields}=await import('../catalog-editorial.js')
  const a={name:'Lune',role:'Nord',bio:''}
  const b={...a,bio:'Paris',personId:4,roleId:5}, c={...b,role:'Sud',roleId:6}
  assert.deepEqual(mergeFields({cast:[a]},{cast:[b,c]}).cast,[b,c])
  const d={...b,personId:7}
  assert.deepEqual(mergeFields({cast:[b]},{cast:[d]}).cast,[b,d])
  const list=Array.from({length:256},(_,i)=>({...b,personId:i+10}))
  const changed=mergeFields({cast:list},{cast:[{...list[255],bio:'Rome'},d]})
  assert.equal(changed.cast[255].bio,'Rome')
  assert.equal(changed.coverage,'partial')
})

test('Une source au-delà des 2 000 positions reste documentée sans annoncer la complétude globale',async()=>{
  const {projectEditorial}=await import('../catalog-editorial.js')
  const episodes=Array.from({length:2001},(_,i)=>({id:i+1,name:'Ép. '+(i+1),season:1,number:i+1}))
  const item={id:123,provider:'TVmaze',automatic:true,fieldCoverage:{},...seriesDetails({id:123,name:'Aube',_embedded:{episodes}})}
  const [last]=projectEditorial([{type:'series',episodes:[2001],season:1}],item)
  assert.equal(last.editorial.episodes.length,1)
  assert.equal(last.editorial.episodes[0].title,'Ép. 2001')
  assert.equal(last.editorial.coverage,'partial')
})

test('Dates Wikidata · une réédition, un rang déprécié ou une naissance ne déterminent pas le film',()=>{
  const claim=(value,rank='normal')=>({rank,mainsnak:{datavalue:{value}}})
  const date=(year,rank,precision=11)=>claim({time:'+'+year+'-01-01T00:00:00Z',precision},rank)
  const read=claims=>entityDetails({id:'Q42',labels:{fr:{value:'Aube'}},claims})
  const releases=[date(2023),date(2019),date(1999,'deprecated'),date(1980,'normal',8)]
  assert.equal(read({P577:releases}).year,'2019')
  assert.equal(read({P577:releases.reverse()}).year,'2019')
  assert.equal(read({P577:[...releases,date(2021,'preferred')]}).year,'2021')
  const birth={P569:[date(2019)]}
  assert.equal(read(birth).year,undefined)
  assert.equal(read({...birth,P31:[claim({id:'Q5'})]}).dates,'2019')
})
