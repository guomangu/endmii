// Fixed expectations independent of both parsers. Synthetic names only.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {analyze} from '../catalog-engine.js'
const dir=process.argv[2]
const umc=dir&&await import(pathToFileURL(dir+'/pipeline/lexicalParser.js'))
const folder=dir&&await import(pathToFileURL(dir+'/folderGrouper.js'))
const names=['Marée haute','Небо','星の街','Rio Claro','مدينة','Les jardins','Signal noir','Rivage']
const fixtures=[], dirs=new Map()
function input(family,parts,name,want){
  let parent=''
  for(const name of parts){
    const id=parent+'/'+name
    dirs.set(id,{id,name,folder:true,parent})
    parent=id
  }
  fixtures.push({family,parts,want,entry:{id:String(fixtures.length),name:name+'.mkv',parent}})
}
for(const [i,title] of names.entries()){
  const year=2005+i
  for(const [family,range] of [['parentheses','('+year+') (01-12)'],['brackets','['+year+'] [01-12]'],['dash','('+year+') [01 – 12]']]){
    for(let n=1;n<=12;n++){
      input(family,['[Groupe] '+title+' '+range+' [1080p]'],'[Groupe] '+title+' ('+year+') - '+String(n).padStart(2,'0')+' [1080p]',[title,year,null,n])
    }
  }
  for(const [season,label] of [[1,'Saison 01'],[2,'Season 2'],[3,'Temporada 3']]){
    for(let n=1;n<=5;n++) input('seasons',[title,label],title+'.S0'+season+'E0'+n,[title,null,season,n])
  }
  for(const extension of ['1080p','720p','2160p']) input('films',['Films'],title+' ('+year+') '+extension,[title,year,null,null])
}
const entries=[...dirs.values(),...fixtures.map(f=>f.entry)]
const {rows}=analyze(entries)
assert.equal(rows.length,fixtures.length)
const metrics={}
for(const row of rows){
  const {family,parts,want,entry}=fixtures[Number(row.id)]
  const group=metrics[family]??={total:0,endmii:0,reference:umc?0:null}
  const exact=actual=>JSON.stringify(actual)===JSON.stringify(want)
  group.total++
  if(!row.review&&exact([row.title,row.year,row.season,row.absolute??row.episodes?.[0]])) group.endmii++
  if(umc){
    const file=entry.parent+'/'+entry.name
    const r=umc.parseLexicalFilename(file)
    const context=folder.analyzeFolderGrouping(file,'/'+parts[0])
    if(exact([r.showTitle||r.cleanTitle,r.year,r.seasonNumber??context.seasonNumber,r.absoluteEpisodeNumber??r.episodeNumber])) group.reference++
  }
}
console.table(metrics)
assert.deepEqual(analyze(entries.reverse()).rows,rows)
for(const group of Object.values(metrics)) assert.equal(group.endmii,group.total)
