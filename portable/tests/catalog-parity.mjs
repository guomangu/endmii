// Optional, local-only lexical comparison. Supply the reference module separately.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {analyze} from '../catalog-engine.js'
const reference=process.argv[2] ? (await import(pathToFileURL(process.argv[2]))).parseLexicalFilename : null
const fixture=[]
function add(family,folder,name,title,year,season,episode,absolute){
  fixture.push({family,folder,name:name+'.mkv',expected:[title,year,season,episode,absolute]})
}
for(const [title,year] of [['Mirage',2016],['La traversée',2022],['Весна',1988],['七月',1995]]){
  add('film','Films',title+' ('+year+') 1080p',title,year)
}
for(const title of ['Небо','火星','Lune','Îlot']){
  for(const [code,season,ep] of [['S00E02',0,2],['S02E03',2,3],['1x03',1,3]]){
    add('series','Séries',title+'.'+code,title,undefined,season,ep)
  }
}
for(let n=1;n<=148;n++){
  add('pack','[Refrain] Hunter x Hunter (2011) (01-148) VF VOSTFR [1080p]',
    '[Refrain] Hunter x Hunter (2011) - '+String(n).padStart(2,'0')+' VF VOSTFR [1080p]',
    'Hunter x Hunter',2011,undefined,undefined,n)
}
const folders=new Map(fixture.map(({folder})=>[folder,{id:folder,folder:true,name:folder}]))
const entries=[...folders.values(),...fixture.map(({folder,name},i)=>({id:String(i),parent:folder,name}))]
const {rows}=analyze(entries)
assert.equal(rows.length,fixture.length)
const metrics={}
for(const row of rows){
  const {family,folder,name,expected}=fixture[Number(row.id)]
  const group=metrics[family]??={total:0,endmii:0,reference:reference?0:null}
  group.total++
  assert.deepEqual([row.title,row.year,row.season,row.episodes?.[0],row.absolute],expected,name)
  group.endmii++
  if(reference){
    const r=reference(folder+'/'+name)
    const actual=[r.showTitle||r.cleanTitle,r.year,r.seasonNumber,r.episodeNumber,r.absoluteEpisodeNumber]
    if(actual.every((value,i)=>expected[i]===value)) group.reference++
    else console.warn(name,actual)
  }
}
console.table(metrics)
