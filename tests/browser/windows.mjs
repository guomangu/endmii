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
    const colors = new Set();
    for (const colorScheme of ['light', 'dark']) {
      const mode = `${width} px, ${colorScheme}`;
      phase = 'affichage ' + mode;
      const context = await browser.newContext({ viewport: { width, height }, colorScheme, serviceWorkers: 'block' });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      let failures = 0;
      page.on('pageerror', () => failures++);
      const blocked = [];
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin && request.method() === 'GET' &&
            ['/', '/style.css', '/app.js', '/favicon.ico'].includes(url.pathname) && !url.search) {
          return route.continue();
        }
        blocked.push(request);
        await route.abort('aborted');
      });
      await page.goto(address);
      const field = page.locator('#link');
      const consent = page.locator('#consent');
      const button = page.locator('#connect');
      const error = page.locator('#error');
      await field.waitFor();
      assert.equal(await field.getAttribute('type'), 'password');
      assert.equal(await field.getAttribute('autocomplete'), 'off');
      assert.equal(await consent.isChecked(), false);
      colors.add(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
      const fits = async () => assert.ok(await page.evaluate(() =>
        document.documentElement.scrollWidth <= innerWidth));
      await fits();

      phase = 'refus et consentement ' + mode;
      const sample = '0123456789abcdef'.repeat(4);
      const valid = 'https://guuu.fr/#' + sample;
      await field.fill(valid);
      await button.click();
      await error.filter({ hasText: 'accord' }).waitFor();
      assert.equal(await field.inputValue(), '');
      await consent.check();
      for (const invalid of ['', valid.slice(0, -1), valid + '0', valid + ' ',
        'https://guuu.fr/#' + sample.toUpperCase(), 'http://guuu.fr/#' + sample,
        'https://guuu.fr.invalid/#' + sample, 'https://guuu.fr/?x=1#' + sample]) {
        await field.fill(invalid);
        await button.click();
        await error.filter({ hasText: 'Lien invalide' }).waitFor();
        assert.equal(await field.inputValue(), '');
        assert.equal(page.url(), address);
      }
      await fits();
      assert.equal(blocked.length, 0);
      assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
      assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] });

      phase = 'navigation interceptée ' + mode;
      // Le fragment est visible dans l’intention de navigation, jamais dans la requête HTTP.
      const cdp = await context.newCDPSession(page);
      await cdp.send('Page.enable');
      const destinations = [];
      cdp.on('Page.frameRequestedNavigation', event => destinations.push(event.url));
      await field.fill(valid);
      const [aborted] = await Promise.all([
        page.waitForEvent('requestfailed', r => r.isNavigationRequest()),
        button.click({ noWaitAfter: true })
      ]);
      assert.deepEqual(destinations, [valid]);
      assert.equal(blocked.length, 1);
      assert.equal(blocked[0].url(), aborted.url());
      assert.equal(aborted.url(), 'https://guuu.fr/');
      assert.equal(aborted.method(), 'GET');
      assert.equal(aborted.headers().referer, undefined);
      assert.equal(await field.inputValue(), '');
      assert.equal(await consent.isChecked(), false);
      assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
      assert.equal(failures, 0);
      await context.close();
    }
    assert.equal(colors.size, 2);
    console.log(`Accès Windows · ${width} px · deux thèmes et contrôles validés`);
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
