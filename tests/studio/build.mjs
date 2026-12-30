// All scripts are local classic bundles. The opaque PDF frame cannot import modules.
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
await build({
  absWorkingDir:fileURLToPath(new URL('.',import.meta.url)),
  entryPoints:['studio.js','viewer.js','planner.js'],
  outdir:'.',entryNames:'[name].bundle',bundle:true,platform:'browser',
  format:'iife',target:'chrome130',legalComments:'eof',
  define:{'import.meta.url':'document.baseURI'}
})
