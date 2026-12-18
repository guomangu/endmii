import test from 'node:test'
import assert from 'node:assert/strict'
import {audioTags,readAudioTags,safeCover} from '../audio-tags.js'

const bytes=(...args)=>Buffer.concat(args.map(arg=>typeof arg==='string'?Buffer.from(arg,'latin1'):
  typeof arg==='number'?Buffer.from([arg]):arg))
const be=n=>bytes(n>>>24,n>>>16,n>>>8,n)
const le=n=>be(n).reverse()
const sync=n=>bytes(n>>>21,(n>>>14)&127,(n>>>7)&127,n&127)
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
const picture=bytes(be(3),be(9),'image/png',be(0),be(1),be(1),be(8),be(0),be(png.length),png)
const field=s=>bytes(le(Buffer.byteLength(s)),Buffer.from(s))
const comments=bytes(le(0),le(3),field('ARTIST=Été'),field('DATE=2025-01-02'),
  field('METADATA_BLOCK_PICTURE='+picture.toString('base64')))
const box=(key,...data)=>bytes(be(8+bytes(...data).length),key,...data)
function id3(version=3){
  const frame=(name,...data)=>bytes(name,(version===4?sync:be)(bytes(...data).length),0,0,...data)
  const fake=Buffer.from(png)
  fake.writeUInt32BE(2,20)
  const frames=bytes(frame('TIT2',3,Buffer.from('T\u202eitre\u0000')),frame('TPE1',3,'Artiste'),
    frame('APIC',0,'image/png',0,4,0,fake),frame('APIC',0,'image/png',0,3,0,png))
  return bytes('ID3',version,0,0,sync(frames.length),frames)
}
function ogg(header){
  const packet=bytes(header,comments)
  return bytes('OggS',Buffer.alloc(22),1,packet.length,packet)
}
const flac=bytes('fLaC',134,be(picture.length).subarray(1),picture)
const m4a=bytes(box('ftyp','M4A '),box('moov',box('udta',box('meta',be(0),box('ilst',
  box('covr',box('data',be(14),be(0),png)),box('©alb',box('data',be(1),be(0),'Album')))))))
for(const [kind,input,expected] of [
  ['ID3v2.3',id3(),{title:'T itre',artist:'Artiste'}],
  ['ID3v2.4',id3(4),{title:'T itre',artist:'Artiste'}],
  ['M4A',m4a,{album:'Album'}],
  ['FLAC',flac,{}],
  ['Vorbis',ogg('\x03vorbis'),{artist:'Été',year:'2025'}],
  ['Opus',ogg('OpusTags'),{artist:'Été',year:'2025'}]
]) test(kind+' • pochette et texte',async()=>{
  const {cover,...tags}=audioTags(input)
  assert.deepEqual(tags,expected)
  assert.equal(cover.type,'image/png')
  assert.deepEqual(Buffer.from(await cover.arrayBuffer()),png)
  assert.doesNotThrow(()=>audioTags(input.subarray(0,input.length-9)))
})

test('Sans balises, hors limites et types inconnus',()=>{
  for(const input of [null,bytes('ID3'),bytes('fLaC'),bytes('OggS'),bytes('RIFF'),
    bytes(Buffer.alloc(4194304),id3()),bytes('ID3',4,0,0,255,255,255,255)]){
    assert.deepEqual(audioTags(input),{})
  }
  const huge=Buffer.from(png)
  huge.writeUInt32BE(4097,16)
  for(const data of [huge,bytes('<svg onload="eval()"/>'),png.subarray(0,-1),Buffer.alloc(2097153)])
    assert.equal(safeCover(data),undefined)
})

test('M4A long • saut de mdat 64 bits sans recherche de motifs dans les données',async()=>{
  const length=2**34
  const head=bytes(m4a.subarray(0,12),be(1),'mdat',be(4),be(0))
  const tail=m4a.subarray(12)
  const offset=12+length
  const reads=[]
  const tags=await readAudioTags(offset+tail.length,async(start,n)=>{
    reads.push(start)
    return start<offset?head.subarray(start,start+n):tail.subarray(start-offset,start-offset+n)
  })
  assert.deepEqual(reads,[0,12,20,offset,offset+8])
  assert.equal(tags.album,'Album')
  assert.equal(tags.cover.size,png.length)
  const malformed=bytes(head,tail)
  assert.deepEqual(await readAudioTags(malformed.length,(p,n)=>malformed.subarray(p,p+n)),{})
})
