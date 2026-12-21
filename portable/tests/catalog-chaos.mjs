// Fixed expectations independent of the production parser. No file I/O or API.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {analyze,analyzeSteps} from '../catalog-engine.js'
import {automaticIdentity} from '../catalog-batch.js'

const names=['Aube','La Nuit','Météores','L’Île','Aurora','Cœur','冬の夢','Mañana','Κύμα','Север']
const releases=[
  '1080P HDRiP MULTI VFF AC3 SUBFOCES X264-SubZero',
  'MULTi.VFF.1080p.BluRay.x265.AC3.PROPER-BZBDR',
  '2160p.UHD.BluRay.REMUX.HDR10.DV.HEVC.TrueHD.7.1.Atmos-GROUP',
  '[MULTI VFF] [BluRay 1080p] [DTS-HD MA 5.1] x265 10bits',
  '720p WEBRip AAC2.0 x264-GRP','[22F4AC21]','{tmdb-12345}','[imdb-tt1234567]',
  '1080p.BluRay.x264.AAC5.1-[YTS.MX]','1080p.BluRay.x264.DTS-HD.MA.5.1-FGT',
  '1080p_WEB-DL_DD5.1_H264-GRP','VOSTFR.720p.HDTV.x264-TEAM',
  '1080p.BluRay.REMUX.AVC.DTS-HD.MA.7.1','1080p.NF.WEB-DL.DDP5.1.x265.10bit',
  '[4K HDR]','FRENCH DVDRip XviD AC3-Team','[720p] [WEB-DL] [MULTi] [AAC]',
  '1080p FR EN HEVC','4K HDR10+ Dolby Vision 2160p HEVC','720p.BRRip.XviD.AC3-GROUP']
test('RC43 · 2 400 variantes de distribution, sans fuite de suffixe ni fusion entre années',()=>{
  const files=[],expected=new Map()
  for(const title of names) for(const year of [1977,2021]) for(const sep of ['.','_',' '])
    for(const release of releases) for(const extension of ['MKV','mp4']){
      const id=String(files.length),name='[Exemple.org] '+title.replaceAll(' ',sep)+sep+'('+year+')'+sep+release+'.'+extension
      expected.set(id,{title,year})
      files.push({id,name,parent:''})
    }
  const check=rows=>{
    assert.equal(rows.length,2400)
    const groups=new Map()
    for(const row of rows){
      const {title,year}=expected.get(row.id)
      assert.deepEqual([row.type,row.title,row.year,automaticIdentity(row)?.term],['film',title,year,title],row.name)
      const identity=title+' '+year
      if(groups.has(row.group)) assert.equal(groups.get(row.group),identity)
      groups.set(row.group,identity)
    }
    assert.equal(groups.size,20)
  }
  check(analyze(files).rows)
  check([...analyzeSteps(files.reverse(),null,37)].flatMap(step=>step.rows))
})

test('RC43 · distinguer dates, titres numériques, résolutions et données privées',()=>{
  const read=name=>analyze([{id:'v',name:name+'.mkv',parent:''}]).rows[0]
  for(const [title,year] of [['Blade Runner 2049',2017],['Wonder Woman 1984',2020],['007 Spectre',2015],
    ['2001 A Space Odyssey',1968],['1917',2019],['300',2006],['2012',2009]]){
    const row=read(title+' ('+year+')')
    assert.deepEqual([row.type,row.title,row.year],['film',title,year])
  }
  for(const label of ['Privé','Privée','Privé','Vacances','Screen Recording','Zoom Meeting','Teams meeting',
    'Réunion','IMG_20201212','VID-20200101-WA0001','PXL_20230202_121212','Screenshot','Capture d’écran']){
    for(const suffix of [' (2022)',' 2022 1080p BluRay x264-GRP']){
      assert.equal(automaticIdentity(read(label+suffix)),undefined,label)
    }
  }
  for(const name of ['Aube 2011 2012','Aube 2011-2012 1080p','Aube 2011 - sample','Aube.2011.1080p.www.example.com',
    'Aube 2011 [inconnu]','Aube 2011 1080p.exe','Aube 2011 1080p.vacances','Aube.2011.1080p.trailer']){
    assert.equal(automaticIdentity(read(name)),undefined,name)
  }
})
