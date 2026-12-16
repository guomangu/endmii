import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

let server, browser;
let phase = 'lancement du binaire';
try {
  const binary = process.argv[2];
  assert.ok(binary && isAbsolute(binary));
  server = spawn(binary, ['--preview'], { stdio: ['ignore', 'pipe', 'ignore'], env: {} });
  const lines = createInterface({ input: server.stdout });
  const signal = AbortSignal.timeout(10000);
  const [address] = await Promise.race([
    once(lines, 'line', { signal }),
    once(server, 'exit', { signal }).then(() => { throw Error(); })
  ]);
  assert.match(address, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/$/);
  const origin = new URL(address).origin;
  phase = 'démarrage Chromium';
  browser = await chromium.launch({ args: [
    '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1',
    '--disable-background-networking', '--no-proxy-server'
  ] });
  for (const [width, height] of [[320, 640], [390, 844], [1440, 900]]) {
    const page=await browser.newPage({viewport:{width,height},serviceWorkers:'block'})
    const blocked=[]
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).origin===origin)return route.continue()
      blocked.push(route.request().method())
      return route.abort()
    })
    await page.goto(address)
    await page.waitForURL(origin+'/portable/',{timeout:10000})
    await page.locator('#kit-manager').waitFor({timeout:10000})
    assert.deepEqual(blocked,[])
    assert.equal(await page.locator('#link').count(),0)
    await page.close()
    console.log('Client Windows local OK',width)
  }
} catch {
  console.error('Échec du contrôle Windows pendant ' + phase);
  process.exitCode = 1;
} finally {
  if (server?.pid && server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  await browser?.close();
}
