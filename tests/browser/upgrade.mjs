import {captureScreen} from './capture.mjs'
import {chromium} from 'playwright'
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,rm,readFile,cp} from 'node:fs/promises'
import {strict as assert} from 'node:assert'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {join} from 'node:path'

const root=fileURLToPath(new URL('../../',import.meta.url))
const output=join(root,'target','upgrade')
const rc='20e72f0a586a8809a9654905afccb25f9df4dc76b4f8a33b20a9310324101c48'
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
const next=git('rev-parse','HEAD')
git('cat-file','-e',rc+'^{commit}')
await mkdir(output,{recursive:true})
const work=await mkdtemp(join(output,'run-'))
try{
  for(const rev of new Set([rc,next])){
    const dir=join(work,rev)
    await mkdir(dir)
    const archive=join(work,rev+'.tar')
    git('archive','--format=tar','--output='+archive,rev,'portable')
    execFileSync('tar',['-xf',archive,'-C',dir])
  }
  const {storage,objects,base,origin,unexpected}=await import(
    pathToFileURL(join(work,rc,'portable/tests/mock-s3.mjs')).href)
  await exercise({storage,objects,base,origin,unexpected})
}finally{
  await rm(work,{recursive:true,force:true})
}

async function exercise({storage,objects,base,origin,unexpected}){
  const filename='Rapport fictif – décembre.txt',buffer=Buffer.from('Exemple de migration entre deux clients GUUU.')
  for(const version of [1,2]){
    const dir=await mkdtemp(join(work,'browser-'))
    const original=dir+'-before-migration'
    let context,saved
    objects.clear()
    try{
      for(const [index,rev] of [rc,next,rc,next,rc].entries()){
        const width=[1280,390,768,320,768][index]
        const count={read:0,write:0,bytes:0}
        context=await chromium.launchPersistentContext(index===4?original:dir,{viewport:{width,height:844},serviceWorkers:'block',args:['--host-resolver-rules=MAP * ~NOTFOUND']})
        context.setDefaultTimeout(15000)
        const page=context.pages()[0]
        page.on('pageerror',err=>unexpected.push(err.name))
        await context.route('**/*',async r=>{
          const url=r.request().url()
          if(url.startsWith(base)){
            const file=url.slice(base.length)||'index.html'
            assert.match(file,/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/)
            return r.fulfill({path:join(work,rev,'portable',file)})
          }
          if(url.startsWith(origin+'/')){
            if(r.request().method()==='PUT')count.write++
            else count.read++
            const body=r.request().postDataBuffer()
            if(body)count.bytes+=body.length
          }
          return storage(r)
        })
        const start=Date.now()
        await page.goto(base)
        const password='fictive-pass-12345'
        if(index===0){
          await page.selectOption('#mode','create')
          if(version===2)await page.check('#create-v2')
          await page.check('#remember-direct')
          for(const [id,value] of Object.entries({url:origin,region:'eu-west-4',username:'demo-owner',accessKey:'demo-access',secretKey:'demo-secret',password}))await page.fill('#'+id,value)
          await page.click('#connect')
          await page.check('#ack')
          await page.click('#continue')
          await page.waitForSelector('#drive')
          await page.click('#import-toggle')
          const chooser=page.waitForEvent('filechooser')
          await page.click('#upload-files')
          await (await chooser).setFiles({name:filename,mimeType:'text/plain',buffer})
        }else{
          await page.waitForSelector('#local-login')
          assert.equal(await page.isVisible('#url'),false)
          await page.fill('#local-password',password)
          await page.click('#unlock')
        }
        const row=page.locator('.entry').filter({hasText:filename})
        if(index===2){
          // RC17 only understands v1 journal anchors. A migrated profile must
          // fail closed there, without invalidating the current client.
          await page.getByText('Mot de passe incorrect ou profil local indisponible.',{exact:true}).waitFor()
          assert.equal(await page.isVisible('#drive'),false)
          assert.deepEqual(count,{read:0,write:0,bytes:0})
          assert.deepEqual(objects,saved)
          assert.deepEqual(unexpected,[])
          await context.close()
          context=null
          console.log({version,index,legacyProfileRejected:true})
          continue
        }
        await row.waitFor()
        const ready=Date.now()-start
        await captureScreen(page,{path:join(output,'v'+version+'-'+index+'-'+rev+'.png')})
        if(index===0){
          saved=new Map([...objects].map(([key,data])=>[key,Buffer.from(data)]))
          assert.ok(saved.size>=3)
        }else{
          if(!await row.getByRole('button',{name:'Télécharger'}).isVisible())await row.getByRole('button',{name:'Actions · '+filename}).click()
          const pending=page.waitForEvent('download')
          await row.getByRole('button',{name:'Télécharger'}).click()
          const downloaded=await pending
          assert.deepEqual(await readFile(await downloaded.path()),buffer)
          assert.equal(count.write,0)
          assert.deepEqual(objects,saved)
        }
        assert.deepEqual(unexpected,[])
        console.log({version,index,rev,width,ready,...count})
        await context.close()
        context=null
        if(index===0) await cp(dir,original,{recursive:true})
      }
    }finally{await context?.close();await rm(dir,{recursive:true,force:true})}
  }
}
