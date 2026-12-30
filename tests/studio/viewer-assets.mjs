// Both relays inline these exact bytes in their sandboxed, opaque iframe.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

export async function viewerAssets(build){
  const dir=new URL('./',import.meta.url)
  const [bundle,css]=await Promise.all([build({
    absWorkingDir:fileURLToPath(dir),entryPoints:['viewer.js'],write:false,bundle:true,
    platform:'browser',format:'iife',target:'chrome130',legalComments:'eof',
    define:{'import.meta.url':'document.baseURI'},metafile:true,logLevel:'silent'
  }),readFile(new URL('studio.css',dir),'utf8')])
  assert(bundle.outputFiles.length===1 && Object.values(bundle.metafile.outputs).every(out=>!out.imports.length))
  const code=bundle.outputFiles[0].text
  assert(!/<\/script/i.test(code) && !/<\/style/i.test(css))
  return {code,css}
}
