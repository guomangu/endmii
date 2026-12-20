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
