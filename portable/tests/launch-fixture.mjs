import {chromium,firefox} from '../../tests/browser/node_modules/playwright/index.mjs'

// The fixture intercepts requests before navigation. Keep Chromium's extra
// DNS guard and restrict its localhost exception to suites that use port 1420.
export function launchFixture({loopback=false}={}){
  if(process.argv.includes('--firefox')) return firefox.launch()
  const exceptions=loopback?',EXCLUDE 127.0.0.1':''
  return chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND'+exceptions]})
}
