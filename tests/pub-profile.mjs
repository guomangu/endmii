import {launchFixture} from '../portable/tests/launch-fixture.mjs'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {bucket} from '../portable/tests/mock-s3.mjs'

export async function profiles(old,fixtures){
  const browser=await launchFixture()
  const app='https://app.example.invalid',source='https://bucket.example.invalid'
  const violations=[]
  try{
    const page=await browser.newPage({serviceWorkers:'block'})
    let objects,root,reads=0
    await page.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url())
      if(request.method()==='GET'){
        if(url.origin===app && url.pathname==='/')
          return route.fulfill({contentType:'text/html',body:'<!doctype html><title>RC55</title>'})
        if(url.origin===app && /^\/portable\/[a-z0-9-]+\.js$/.test(url.pathname))
          return route.fulfill({contentType:'text/javascript',body:await readFile(join(root,url.pathname))})
        if(url.origin===source){
          reads++
          return bucket(route,source,objects)
        }
      }
      violations.push(request.method()+' '+url.origin)
      await route.abort()
    })
    for(const [index,fixture] of fixtures.entries()){
      const version=index+1
      objects=new Map(fixture.objects.map(([k,v])=>[fixture.reference+k,Buffer.from(v,'base64')]))
      let baseline
      for(const stage of ['legacy','disabled','enabled','rollback']){
        root=['legacy','rollback'].includes(stage)?old:process.cwd()
        await page.goto(app)
        const result=await page.evaluate(async({source,version,reference,stage})=>{
          const {open}=await import('/portable/engine.js')
          const cfg={url:source,username:'demo'+version,region:'eu-west-1',accessKey:'AKIA',secretKey:'SECRET'}
          const vault=await open(cfg,'mot-de-passe-long-12',{reference,version})
          const folder=vault.entries.find(f=>f.name==='Privé')
          const file=vault.entries.find(f=>f.parent===folder.id)
          const clear=await (await vault.read(file.id)).text()
          if(stage==='enabled'){
            const ctx=await vault.publicationContext([folder.id,file.id])
            await ctx.check()
            if(ctx.entries.length!==2)throw Error('Sélection doublonnée')
            const entry=ctx.entries.find(e=>e.id===file.id)
            const bytes=await ctx.read(entry,0,entry.size)
            if(new TextDecoder().decode(bytes)!==clear)throw Error('Contenu différent')
            if((await ctx.registry.list()).length)throw Error('Registre déjà utilisé')
            await ctx.registry.save({id:'config',marker:version})
            const records=await ctx.registry.list()
            if(records.length!==1 || records[0].marker!==version)throw Error('Confusion de compte')
            ctx.registry.close()
            vault.lock()
            try{await ctx.read(entry,0,entry.size);throw Error('Lecture après verrouillage')}
            catch(e){if(e.message==='Lecture après verrouillage')throw e}
          }else vault.lock()
          return {clear,schemas:(await indexedDB.databases()).filter(d=>!d.name.startsWith('guuu-publications-')).sort((a,b)=>a.name.localeCompare(b.name))}
        },{source,version,reference:fixture.reference,stage})
        assert.equal(result.clear,'Échantillon '+version)
        baseline??=result.schemas
        assert.deepEqual(result.schemas,baseline)
        assert.deepEqual(violations,[])
        assert.deepEqual([...objects].map(([k,v])=>[k.slice(fixture.reference.length),v.toString('base64')]),fixture.objects)
      }
    }
    console.log(JSON.stringify({reads,violations,profiles:fixtures.length}))
  }finally{await browser.close()}
}
