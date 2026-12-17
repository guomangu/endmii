import {build} from 'vite'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

const local = path => fileURLToPath(new URL(path, import.meta.url))
const licenses = await Promise.all(['LICENSE.xmldom','../../portable/LICENSE.hash-wasm']
  .map(name => readFile(local(name),'utf8')))
await build({
  configFile:false, publicDir:false, envDir:false,
  build:{
    ssr:local('runner.mjs'), target:'node22', outDir:local('../../target/transfer'),
    minify:false, emptyOutDir:false,
    rolldownOptions:{output:{codeSplitting:false,format:'cjs',entryFileNames:'runner.cjs',
      banner:licenses.map(text=>'/*!\n'+text.replaceAll('*/','* /')+'\n*/').join('\n')}}
  },
  ssr:{noExternal:true}
})
