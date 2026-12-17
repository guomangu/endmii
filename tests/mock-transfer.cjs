// Child preload. The only endpoint is a directory inside the disposable cwd.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const root='objects'
require('node:net').Socket.prototype.connect=()=>assert.fail('Réseau interdit')
global.fetch=async (url,options)=>{
  const u=new URL(url)
  assert.equal(u.origin,'https://bucket.s3.example.invalid')
  const prefix=u.searchParams.get('prefix')
  if(prefix!==null){
    const paths=fs.readdirSync(root,{recursive:true}).filter(k=>
      k.startsWith(prefix) && fs.statSync(path.join(root,k)).isFile())
    const items=paths.map(k=>'<Contents><Key>'+k+'</Key><Size>'+
      fs.statSync(path.join(root,k)).size+'</Size></Contents>').join('')
    return new Response('<ListBucketResult><Prefix>'+prefix+'</Prefix><IsTruncated>false</IsTruncated><KeyCount>'+
      paths.length+'</KeyCount>'+items+'</ListBucketResult>')
  }
  const key=u.pathname.slice(1)
  assert.match(key,/^guuu-portable-v1\/[a-f0-9]{64}\/(account\.key|journal\/[a-f0-9]{64}|data\/[a-f0-9]{64}\/\d+)$/)
  const file=path.join(root,key)
  fs.appendFileSync('operations',options.method+' '+key+'\n')
  if(options.method==='PUT'){
    if(fs.existsSync(file)) return new Response('',{status:412})
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,options.body,{flag:'wx'})
    if(key.includes('/data/') && fs.existsSync('interrupt')){
      fs.renameSync('interrupt','runtime/command')
    }
    return new Response('')
  }
  return fs.existsSync(file)?new Response(fs.readFileSync(file)):new Response('',{status:404})
}
