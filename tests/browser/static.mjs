import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';

export async function checkStatic(browser) {
  const assets = new Map();
  for (const path of ['index.html', 'style.css', 'companion/index.html', 'companion/style.css', 'companion/app.js', 'companion/windows.js']) {
    const data = await readFile(new URL('../../web/' + path, import.meta.url));
    const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html';
    assets.set('/' + path, { data, type });
  }
  const server = createServer((request, response) => {
    const asset = assets.get(request.url);
    if (!asset || request.method !== 'GET') return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' }).end(asset.data);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height }, locale: 'fr-FR' });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        if (['fetch', 'xhr'].includes(request.resourceType())) errors.push('Appel API sans session');
      });
      const fits = async () => assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `Débordement de la page statique à ${width}px`
      );
      await page.goto(origin + '/index.html');
      await fits();
      await page.getByRole('link', { name: /Vérifier la signature/ }).click();
      assert.equal(new URL(page.url()).hash, '#verification');
      const guide = page.locator('#verification');
      await guide.waitFor();
      const text = await guide.innerText();
      assert.match(text, /clé de test/);
      assert.match(text, /openssl pkeyutl -verify/);
      assert.match(text, /sha256sum -c SHA256SUMS/);
      for (const filename of ['guuu-linux-x86_64.tar.gz', 'SHA256SUMS', 'SHA256SUMS.sig', 'guuu-ed25519.pem']) {
        await page.locator(`a[download][href="${filename}"]`).waitFor();
      }
      await fits();
      for (const fragment of ['', '#invalide']) {
        // Forcer un nouveau document pour réexécuter la validation du fragment.
        await page.goto('about:blank');
        await page.goto(origin + '/companion/index.html' + fragment);
        await page.locator('#status').filter({ hasText: 'Session fermée' }).waitFor();
        assert.equal(new URL(page.url()).hash, '');
        assert.ok(await page.locator('#refresh').isDisabled());
        assert.ok(await page.locator('#library').isHidden());
        assert.equal(await page.locator('#files button.file').count(), 0);
        for (const theme of ['dark', 'light', 'dark']) {
          const selected = page.locator('#theme-' + theme);
          await selected.click();
          assert.equal(await selected.getAttribute('aria-pressed'), 'true');
          assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
          assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
          await fits();
        }
        await page.reload();
        await page.locator('#status').filter({ hasText: 'Session fermée' }).waitFor();
        assert.equal(await page.locator('#theme-light').getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('#theme-dark').getAttribute('aria-pressed'), 'false');
        await fits();
      }
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`Guide et refus sans session validés à ${width} × ${height}`);
    }
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
  }
}
