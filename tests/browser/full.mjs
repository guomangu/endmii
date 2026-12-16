// Ne jamais imprimer les exceptions WebDriver ou Playwright (URL de session).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const [driver, native, binary] = process.argv.slice(2);
let phase = 'isolation';
let child, browser, session, base;
async function port() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const number = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return number;
}
async function wd(path, data, method = data ? 'POST' : 'GET') {
  const response = await fetch(base + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  assert.ok(response.ok);
  return (await response.json()).value;
}
async function until(test) {
  for (let i = 0; i < 120; i++) {
    const value = await test();
    if (value) return value;
    await sleep(100);
  }
  throw Error();
}
const execute = script => wd(session + '/execute/sync', { script, args: [] });
const click = selector => until(() => execute(`
  const el=document.querySelector('${selector}');
  if(!el || el.disabled) return false;
  el.click(); return true;`));
const hasFolder = name => until(() => execute(`
  return [...document.querySelectorAll('.list .row')].some(row=>row.textContent.includes('${name}'));`));

try {
  assert.equal(process.env.GUUU_ISOLATED, '1');
  assert.match(process.env.HOME, /^\/dev\/shm\/guuu-full\.[a-zA-Z0-9]+$/);
  assert.ok(process.env.DBUS_SESSION_BUS_ADDRESS && process.cwd() === process.env.HOME);
  phase = 'démarrage WebDriver';
  const outer = await port();
  let inner = await port();
  while (inner === outer) inner = await port();
  base = 'http://127.0.0.1:' + outer;
  child = spawn(driver, ['--port', String(outer), '--native-port', String(inner),
    '--native-driver', native], { detached: true, stdio: 'ignore' });
  await until(() => wd('/status').then(value => value.ready).catch(() => false));
  phase = 'ouverture du bureau';
  const result = await wd('/session', { capabilities: {
    alwaysMatch: { 'tauri:options': { application: binary } }
  } });
  session = '/session/' + result.sessionId;
  phase = 'déverrouillage du profil temporaire';
  await click('main .empty button.primary');
  await until(() => execute("return document.querySelector('#web-start')?.disabled"));
  assert.equal(await execute("return document.querySelector('#web-consent').checked"), false);
  phase = 'création du dossier depuis le bureau';
  await click('main .heading button.outline');
  await until(() => execute(`
    const input=document.querySelector('dialog[open] input');
    if(!input) return false;
    input.value='DossierBureau';
    input.dispatchEvent(new Event('input',{bubbles:true})); return true;`));
  await click('dialog[open] form button.primary');
  await hasFolder('DossierBureau');
  phase = 'consentement web';
  await click('#web-consent');
  await click('#web-start');
  const link = await until(() => execute("return document.querySelector('#web-url')?.value || ''"));
  assert.match(link, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/#[a-f0-9]{64}$/);
  phase = 'démarrage Chromium';
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', () => errors.push('JavaScript'));
  page.on('request', request => {
    if (new URL(request.url()).origin !== new URL(link).origin) errors.push('origine');
  });
  phase = 'lecture du dossier dans le navigateur';
  await page.goto(link);
  assert.equal(new URL(page.url()).hash, '');
  await page.getByText('DossierBureau', { exact: true }).first().waitFor();
  assert.equal(await page.locator('#web-start,#web-url,#companion-start').count(), 0);
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['dark', 'light']) {
      phase = `thème ${theme} à ${width}px`;
      await page.locator('#settings-open').click();
      const [saved] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/theme_' + theme)),
        page.locator('#theme-' + theme).click()
      ]);
      assert.ok(saved.ok());
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
      await page.keyboard.press('Escape');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    phase = `création web à ${width}px`;
    const name = 'DossierWeb' + width;
    await page.getByRole('button', { name: 'Nouveau dossier' }).click();
    await page.getByLabel('Nom du dossier').fill('invalide/ici');
    await page.getByRole('button', { name: 'Créer', exact: true }).click();
    await page.locator('dialog[open] [role=alert]').waitFor();
    await page.getByLabel('Nom du dossier').fill(name);
    await page.getByRole('button', { name: 'Créer', exact: true }).click();
    await page.locator('.list .row').filter({ hasText: name }).waitFor();
    phase = `relecture bureau à ${width}px`;
    await click('header button[aria-label="Actualiser"]');
    await hasFolder(name);
  }
  phase = 'révocation et verrouillage';
  assert.deepEqual(errors, []);
  await click('#web-stop');
  await until(() => execute("return !!document.querySelector('#web-start:disabled')"));
  const refused = await fetch(new URL(link).origin + '/', {
    redirect: 'error', signal: AbortSignal.timeout(3000)
  }).then(r => !r.ok, e => e.cause?.code === 'ECONNREFUSED');
  assert.ok(refused);
  phase = 'expiration après arrêt et retrait des données';
  await page.getByText(/Session web terminée/).waitFor({ timeout: 30000 });
  assert.equal(await page.locator('.list .row').count(), 0);
  await page.close();
  phase = 'fermeture depuis le navigateur';
  await click('#web-consent');
  await click('#web-start');
  const second = await until(() => execute("return document.querySelector('#web-url')?.value || ''"));
  assert.ok(link !== second);
  const reopened = await browser.newPage();
  await reopened.goto(second);
  await reopened.locator('#web-end').click();
  await reopened.getByText(/Session web terminée/).waitFor();
  await until(() => execute("return !!document.querySelector('#web-start:disabled')"));
  await reopened.close();
  if (process.env.GUUU_TEST_GATEWAY === '1') {
    phase = 'passerelle HTTPS locale';
    const {checkGateway} = await import('./gateway.mjs');
    await checkGateway({click, execute, until, progress: value => { phase = value; }});
  }
  phase = 'activation du compagnon mobile';
  await click('#companion-start');
  const companion = await until(() => execute("return document.querySelector('#companion-url')?.value || ''"));
  assert.match(companion, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/#[a-f0-9]{64}$/);
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
  mobile.setDefaultTimeout(10000);
  mobile.on('pageerror', () => errors.push('JavaScript'));
  await mobile.goto(companion);
  await mobile.locator('#library').waitFor();
  assert.equal(new URL(mobile.url()).hash, '');
  assert.equal(await mobile.locator('#files button.file').count(), 0);
  assert.match(await mobile.locator('#status').innerText(), /^0 fichiers/);
  for (const theme of ['dark', 'light']) {
    phase = 'thème compagnon ' + theme;
    const [saved] = await Promise.all([
      mobile.waitForResponse(r => r.url().endsWith('/theme/' + theme)),
      mobile.locator('#theme-' + theme).click()
    ]);
    assert.ok(saved.ok());
    assert.equal(await saved.text(), theme);
    assert.equal(await mobile.locator('html').getAttribute('data-theme'), theme);
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  phase = 'recherche et filtres du compagnon';
  await mobile.locator('#refresh').click();
  await mobile.locator('#search').fill('essai');
  for (const label of ['Images','Musique','Vidéos','Documents','Tous']) {
    await mobile.getByRole('button', {name:label, exact:true}).click();
  }
  await mobile.locator('#sort').click();
  await mobile.locator('details:has(#metadata-key) summary').click();
  await mobile.locator('#metadata-key').fill('artiste');
  await mobile.locator('#metadata-add').click();
  await mobile.locator('#criteria span').waitFor();
  await mobile.locator('#metadata-reset').click();
  assert.equal(await mobile.locator('#criteria span').count(), 0);
  phase = 'révocation du compagnon';
  const [ended] = await Promise.all([
    mobile.waitForResponse(r => r.url().endsWith('/end') && r.request().method() === 'POST'),
    mobile.locator('#end').click()
  ]);
  assert.equal(ended.status(), 204);
  await mobile.locator('#status').filter({ hasText: 'Session fermée' }).waitFor();
  assert.ok(await mobile.locator('#library').isHidden());
  phase = 'retrait du lien du compagnon';
  await until(() => execute("return !document.querySelector('#companion-url') && !!document.querySelector('#companion-start')"));
  assert.deepEqual(errors, []);
  phase = 'verrouillage du bureau';
  await click('header button.outline');
  await until(() => execute("return document.body.innerText.includes('Déverrouiller')"));
  console.log('Bureau, web et compagnon, dossiers bidirectionnels, thèmes, révocation et verrouillage validés.');
} catch {
  console.error('Échec du contrôle isolé pendant ' + phase);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (session) await wd(session, undefined, 'DELETE').catch(() => {});
  if (child?.pid) {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* déjà arrêté */ }
  }
}
