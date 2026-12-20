// Fixed holdout, generated from independent labels. No media or external I/O.
// Run separately to report abstentions, incorrect associations and false joins.
import {analyze} from '../catalog-engine.js'
import {strict as assert} from 'node:assert'
import {test} from 'node:test'
const names=['Brume','L’Île','冬の夢','Météores','تاريخ','Caravane','Horizons','Κύμα','Río','Cœur','Nulle part','Ailleurs','Givre','Vénus','秋','Rêves']
function fixture(){
  const entries=[], truth=new Map()
  function source(parent,name,label){
    const id=String(entries.length)
    entries.push({id,parent,name})
    truth.set(id,label)
  }
  function folder(name,parent=''){
    const id=String(entries.length)
    entries.push({id,name,parent,folder:true})
    return id
  }
  const films=folder('Écran'), music=folder('Musique'), shows=folder('Séries')
  for(let i=0;i<200;i++){
    const name=names[i%names.length]+' '+(i+1), slug=name.replaceAll(' ','.'),year=1950+i%65
    for(const [j,file] of [
      slug+'.'+year+'.1080p.mkv', name+' ('+year+').mp4',
      slug+'.'+(year+1)+'.avi',slug+'.'+(year+1)+'.HEVC.MKV','IMG_'+(3000+i)+'.mp4'
    ].entries()){
      const version=year+Math.floor(j/2)
      source(films,file,{type:'film',title:name,year:version,entity:'f'+i+'-'+version})
    }
    const group=folder(name,shows), season=1+i%9, episodes=folder('Season '+season,group)
    for(const [j,file] of [
      slug+'.S0'+season+'E01.mp4',slug+'.'+season+'x02.mkv',slug+' Saison '+season+' Épisode 03.MKV',
      '04.mp4','download.mkv'
    ].entries()) source(j<3?group:episodes,file,{type:'series',title:name,season,episode:j+1,entity:'s'+i})
    const artist=names[(i+7)%names.length]+' Band '+i, album=folder(name,folder(artist,music))
    const disc1=folder('CD1',album),disc2=folder('CD2',album)
    for(let j=0;j<5;j++){
      const disc=j<3?1:2,track=1+j%3,title=names[(j+3)%names.length]
      source(disc===1?disc1:disc2,j===4?'track02.mp3':'0'+track+' - '+title+(j%2?'.flac':'.mp3'),
        {type:'music',album:name,title,artist,disc,track,entity:'m'+i})
    }
    for(const [family,root,type] of [['Podcasts','Radio ','podcast'],['Livres audio','Tome ','audiobook']]){
      const albumName=root+name,parent=folder(albumName,folder(family))
      for(let j=0;j<5;j++){
        const title=names[(j+6)%names.length]
        const file=j===4?'download.mp3':(type==='podcast'?'2024-07-0'+(j+1):'Chapitre 0'+(j+1))+' - '+title+'.mp3'
        source(parent,file,{type,album:albumName,title,entity:type+i,...(type==='podcast'?{date:'2024-07-0'+(j+1)}:{track:j+1})})
      }
    }
  }
  return {entries,truth}
}
function report(){
  const {entries,truth}=fixture(),stats={},groups=new Map()
  const {rows}=analyze(entries)
  assert.equal(rows.length,truth.size)
  for(const row of rows){
    const {entity,episode,...expected}=truth.get(row.id)
    const s=stats[expected.type]??={total:0,identified:0,correct:0,wrong:0,merges:0}
    s.total++
    if(row.review) continue
    s.identified++
    const cross=groups.has(row.group)&&groups.get(row.group)!==entity
    if(cross) s.merges++
    groups.set(row.group,entity)
    if(!cross&&Object.entries(expected).every(([key,value])=>row[key]===value)&&
      (!episode||row.episodes?.length===1&&row.episodes[0]===episode)) s.correct++
    else s.wrong++
  }
  return stats
}
test('Corpus synthétique distinct — précision, abstentions et collisions',()=>{
  const results=report()
  for(const [kind,s] of Object.entries(results)){
    const precision=100*s.correct/s.identified
    console.log(kind,JSON.stringify({...s,precision,coverage:100*s.identified/s.total,correctionsPer1000:s.wrong*1000/s.total}))
    assert.equal(s.total,1000)
    assert.equal(s.merges,0)
    assert.ok(precision>=99 && s.identified>0)
  }
})
