import test from 'node:test'
import assert from 'node:assert/strict'
import {shopQuery,verifyShopUrl,shopResults} from '../catalog-shop.js'
import {createScheduler,createMemoryLedger} from '../catalog-scheduler.js'

const album={wrapperType:'collection',collectionType:'Album',collectionName:'Mozart',
  collectionViewUrl:'https://music.apple.com/fr/album/mozart-best-of/591841148?uo=4',
  artworkUrl100:'https://example.invalid/art',previewUrl:'https://example.invalid/preview'}

test('recherche française limitée à cinq références de la catégorie choisie',()=>{
  for(const [kind,entity] of Object.entries({music:'album',film:'movie',series:'tvSeason',audiobook:'audiobook'})){
    const url=shopQuery(kind,'  Amélie &  Jules  ')
    assert.equal(verifyShopUrl(url,kind),true)
    const parsed=new URL(url)
    assert.equal(parsed.origin,'https://itunes.apple.com')
    const media={music:'music',film:'movie',series:'tvShow',audiobook:'audiobook'}[kind]
    assert.deepEqual(Object.fromEntries(parsed.searchParams),{term:'Amélie & Jules',media,entity,country:'FR',limit:'5'})
    for(const bad of [url+'&term=x',url+'&at=x',url+'#',url.replace('limit=5','limit=6'),url.replace('FR','US'),
      url.replace('https','http'),url.replace('/search','/lookup'),url.replace('apple.com','apple.com.invalid')])
      assert.equal(verifyShopUrl(bad,kind),false)
  }
  assert.ok(!verifyShopUrl(shopQuery('film','1917'),'music'))
  for(const title of ['','01','IMG 0001','track01','x.mkv','C:/film','https://example.invalid','a\nX','x'.repeat(121)])
    assert.throws(()=>shopQuery('music',title),{code:'title'})
})

test('liens de boutique FR uniquement, sans promotion, suivi, images ou extraits',()=>{
  assert.deepEqual(shopResults({results:[album,album]},'music'),[
    {name:'Mozart',href:'https://music.apple.com/fr/album/mozart-best-of/591841148'}])
  for(const [kind,url] of [
    ['series','https://itunes.apple.com/fr/tv-season/une-serie/id123'],
    ['film','https://tv.apple.com/fr/movie/film/umc.cmc.12345678'],
    ['audiobook','https://books.apple.com/fr/audiobook/livre/id123']]){
    const record=kind==='film'?{trackName:'Film',trackViewUrl:url}:{collectionName:'Titre',collectionViewUrl:url}
    assert.equal(shopResults({results:[record]},kind)[0].href,url)
  }
  const bad=['http://music.apple.com/fr/album/id1','https://music.apple.com.invalid/fr/album/id1',
    'https://music.apple.com/us/album/id1','https://music.apple.com/fr/track/id1',
    'https://music.apple.com/fr/album/%2Ftest/id1','https://music.apple.com/fr/album/../id123',
    'https://user@music.apple.com/fr/album/id123','https://tv.apple.com/fr/album/id123']
  for(const collectionViewUrl of bad) assert.deepEqual(shopResults({results:[{...album,collectionViewUrl}]},'music'),[])
  assert.deepEqual(shopResults({results:[{...album,collectionName:'<script>'}]},'music'),[])
  assert.equal(shopResults({results:Array.from({length:8},(_,i)=>({...album,collectionViewUrl:'https://music.apple.com/fr/album/id1'+i}))},'music').length,5)
})

test('douze départs par minute glissante, un seul en vol et aucun autre endpoint',async()=>{
  let now=1000,active=0
  const times=[]
  const scheduler=createScheduler({ledger:createMemoryLedger(),now:()=>now,wait:async ms=>{now+=ms}})
  const spec={kind:'music',operation:'search',provider:'itunes',profile:'standard',taskId:'a',scope:'test',allowed:()=>true}
  await assert.rejects(scheduler.run({...spec,url:'https://itunes.apple.com/lookup?id=1'},async()=>assert.fail()),{code:'invalid'})
  await Promise.all(Array.from({length:14},(_,i)=>scheduler.run({...spec,groupId:String(i),url:shopQuery('music','Album '+i)},async()=>{
    assert.equal(++active,1)
    times.push(now)
    await Promise.resolve()
    active--
    return new Response('ok')
  })))
  assert.equal(times.length,14)
  for(let i=1;i<times.length;i++) assert.ok(times[i]-times[i-1]>=5000)
  assert.equal(times[12]-times[0],60000)
  scheduler.close()
})
