// Compare episode partitions using the same show roots and independently known positions.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {analyze} from '../catalog-engine.js'
const dir=process.argv[2]
const umc=dir&&await import(pathToFileURL(dir+'/pipeline/lexicalParser.js'))
const folder=dir&&await import(pathToFileURL(dir+'/folderGrouper.js'))
const roots=dir&&await import(pathToFileURL(dir+'/roots.js'))
const entries=new Map(), expected=new Map(), results={}
function add(title,branch,name,season,episode){
  let parent=''
  for(const part of ['Series',title,...branch]){
    const id=parent+'/'+part
    entries.set(id,{id,name:part,parent,folder:true})
    parent=id
  }
  const id=parent+'/'+name+'.mkv'
  entries.set(id,{id,parent,name:name+'.mkv'})
  expected.set(id,{title,season,episode})
}
for(const title of ['Aube','Marée haute','Небо','星の街','Rio Claro','مدينة']){
  for(let season=1;season<=3;season++){
    const branch=[['Season 1'],[title+' - Saison 02 (2018)'],['S03','Arc Est']][season-1]
    for(let n=1;n<=6;n++){
      const code='S0'+season+'E0'+n
      const names=[title+' - '+code+' - Retour',title+'.'+code,code+' - Voyage','04 - La nuit','Episode 05 - Vent','06']
      add(title,branch,names[n-1],season,n)
    }
  }
  for(const extra of ['Extras','Behind the Scenes','Deleted Scenes','Trailers']) add(title,[extra],title+'.S01E01',null,null)
}
const {rows}=analyze([...entries.values()])
assert.equal(rows.length,expected.size)
function record(source,id,name,s,n,extra,group){
  const want=expected.get(id)
  const scores=results[source]??={positions:0,extras:0,groups:new Map()}
  if(want.season===null){if(extra) scores.extras++;return}
  if(!extra&&name===want.title&&s===want.season&&n===want.episode) scores.positions++
  scores.groups.set(id,group)
}
for(const row of rows){
  const id=row.id
  record('Endmii',id,row.title,row.season,row.episodes?.[0],row.type==='bonus',row.group)
  if(umc){
    const root=await roots.resolveSeriesRoot(id)
    const show=root?.showDir||id
    const f=folder.analyzeFolderGrouping(id,show), p=umc.parseLexicalFilename(id)
    const name=root?.showTitleCandidate||p.showTitle||p.cleanTitle
    record('UMC racine + dossier + nom',id,name,p.seasonNumber??f.seasonNumber,p.episodeNumber??p.absoluteEpisodeNumber,f.isExtra,show)
  }
}
for(const [source,{positions,extras,groups}] of Object.entries(results)){
  let split=0,merged=0
  for(const [a,x] of groups) for(const [b,y] of groups) if(a<b){
    if(expected.get(a).title===expected.get(b).title){if(x!==y) split++}
    else if(x===y) merged++
  }
  console.log(source,{positions,extras,split,merged})
}
assert.equal(results.Endmii.positions,108)
assert.equal(results.Endmii.extras,24)
assert.equal(new Set(results.Endmii.groups.values()).size,6)
