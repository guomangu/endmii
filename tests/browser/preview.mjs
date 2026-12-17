import { checkCast } from './cast.mjs';
import { checkStatic } from './static.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch();
try {
  await checkStatic(browser);
  // Only test routing to the native command, never actually open a browser.
  for (const width of [320, 1440]) {
    const desktop = await browser.newPage({ viewport: { width, height: 800 } });
    desktop.setDefaultTimeout(5000);
    const http = [];
    await desktop.route('**/*', route => {
      const req = route.request();
      if (['fetch', 'xhr'].includes(req.resourceType()) || new URL(req.url()).origin !== 'http://127.0.0.1:1420') {
        http.push(req.method());
        return route.abort();
      }
      return route.continue();
    });
    await desktop.addInitScript(() => {
      Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64' });
      window.isTauri = true;
      window.commands = [];
      const status = { state: 'idle', mode: '', done: 0, total: 0, message: '' };
      window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        window.commands.push(command);
        if (command === 'background_start') {
          if (!window.submission) {
            window.submission = args;
            return { ...status }; // Annulation du sélecteur natif
          }
          window.submission = args;
          Object.assign(status, { state: 'running', mode: args.request.mode, total: 2 * 1024 ** 4 });
        }
        if (command === 'background_control') {
          status.state = { pause: 'paused', resume: 'running', cancel: 'cancelled' }[args.action];
        }
        return { ...status };
      } };
    });
    await desktop.goto('http://127.0.0.1:1420/');
    await desktop.getByRole('heading', { name: 'Ouvrir mon Drive' }).waitFor();
    assert.ok(await desktop.getByRole('button', { name: 'Déverrouiller' }).isEnabled());
    assert.ok(await desktop.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await desktop.getByRole('button', { name: 'Se connecter à S3' }).click();
    assert.deepEqual(await desktop.evaluate(() => window.commands), ['open_portable']);
    const state = value => desktop.locator('#background-status[data-state="' + value + '"]').waitFor();
    await desktop.click('#background-open');
    await desktop.locator('#background-form').waitFor();
    const request = {
      mode: width === 320 ? 'import' : 'export', url: 'https://bucket.s3.example.invalid',
      region: 'eu-west-1', username: 'test', accessKey: 'sample-key',
      secretKey: 'sample-secret', password: 'mot-de-passe-de-test'
    };
    const form = desktop.locator('#background-form');
    await form.locator('[name=password]').fill('essai');
    await desktop.click('#background-clear');
    assert.equal(await form.locator('[name=password]').inputValue(), '');
    for (const [name, value] of Object.entries(request)) {
      const field = desktop.locator('#background-form [name="' + name + '"]');
      if (name === 'mode') await field.selectOption(value);
      else await field.fill(value);
    }
    assert.ok(await desktop.locator('#background-dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
    await desktop.click('#background-start');
    await desktop.waitForFunction(() => !!window.submission);
    assert.deepEqual(await form.evaluate(el => Object.fromEntries(new FormData(el))), request);
    await desktop.click('#background-start');
    await state('running');
    assert.deepEqual(await desktop.evaluate(() => window.submission), { request });
    await desktop.click('#background-pause');
    await state('paused');
    await desktop.click('#background-close');
    await desktop.locator('#background-dialog').waitFor({ state: 'hidden' });
    await desktop.click('#background-open');
    await state('paused');
    await desktop.click('#background-resume');
    await state('running');
    desktop.once('dialog', dialog => dialog.accept());
    await desktop.click('#background-cancel');
    await state('cancelled');
    assert.ok(await desktop.locator('#background-form input').evaluateAll(fields =>
      fields.length === 6 && fields.every(field => !field.value)));
    await desktop.click('#background-close');
    await checkCast(desktop, width);
    assert.deepEqual(http, []);
    await desktop.close();
  }
  for (const [width, height] of [[1440, 900], [1024, 768], [390, 844], [320, 640]]) {
    const page = await browser.newPage({ viewport: { width, height }, locale: 'fr-FR' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const apiCalls = [];
    page.on('request', request => {
      if (new URL(request.url()).pathname.startsWith('/api/')) apiCalls.push(request.method());
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const checkNoTracks = async () => {
      assert.equal(await page.locator('#audio-track, #subtitle-track, .track-options').count(), 0);
    };
    const checkEmptyActions = async (local) => {
      await checkNoTracks();
      assert.equal(await page.locator('#companion-start, #companion-url, #companion-stop').count(), 0);
      assert.equal(await page.locator('#web-start, #web-url, #web-end, #web-stop, #web-consent').count(), 0);
      const importer = button('Importer');
      assert.equal(await importer.count(), local ? 1 : 0);
      if (local) assert.ok(await importer.isDisabled());
      assert.equal(await button('Réessayer').count(), 0);
      assert.equal(await page.locator('#import-destination').count(), 0);
      assert.equal(await button('Copier vers S3').count(), 0);
      assert.equal(await button('Confirmer la copie').count(), 0);
      assert.equal(await page.locator('.row .destination').count(), 0);
      for (const selector of ['select#copy-destination', 'select#destination-filter']) {
        const choices = page.locator(selector);
        assert.equal(await choices.locator('option:not([value=""])').count(), 0);
        assert.equal(await page.locator(selector + ':enabled').count(), 0);
      }
      assert.equal(await button('Exporter').count(), 0);
      assert.equal(await page.getByRole('dialog', { name: 'Exporter en clair' }).count(), 0);
      assert.equal(await button('Choisir la destination').count(), 0);
    };
    const checkWidth = async () => assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `Débordement horizontal à ${width}px`
    );
    for (const fragment of ['#invalide', '']) {
      // Changer de document pour réexécuter le démarrage de l’application.
      await page.goto('about:blank');
      await page.goto('http://127.0.0.1:1420/' + fragment);
      assert.equal(new URL(page.url()).hash, '');
      await page.getByText('Aperçu web').filter({ visible: true }).first().waitFor();
      await page.getByText('Votre espace est vide', { exact: true }).waitFor();
      assert.equal(await page.locator('#background-open, #background-dialog').count(), 0);
      assert.equal(await page.locator('.list .row').count(), 0);
      assert.ok(await button('Actualiser').isDisabled());
      assert.ok(await button('Verrouiller').isDisabled());
      await checkEmptyActions(true);
      await checkWidth();
      assert.deepEqual(apiCalls, []);
    }
    const settings = page.getByRole('dialog', { name: 'Réglages' });
    for (const theme of ['dark', 'light']) {
      await page.locator('#settings-open').click();
      await settings.waitFor();
      await settings.getByText('Les connexions sont disponibles dans l’application de bureau.').waitFor();
      assert.equal(await page.locator('#s3-connect:visible:enabled, #s3-file:visible:enabled').count(), 0);
      assert.equal(await settings.locator('.connection, #settings-destination').count(), 0);
      const selected = settings.locator('#theme-' + theme);
      await selected.click();
      assert.equal(await selected.getAttribute('aria-pressed'), 'true');
      assert.equal(await settings.locator('.themes [aria-pressed="true"]').count(), 1);
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
      await checkWidth();
      assert.ok(await settings.evaluate(el => el.scrollWidth <= el.clientWidth));
      if (theme === 'dark') await page.keyboard.press('Escape');
      else await settings.getByRole('button', { name: 'Fermer' }).click();
      await settings.waitFor({ state: 'hidden' });
      await page.reload();
      await page.locator('#settings-open').waitFor();
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
      assert.equal(await page.locator('dialog[open]').count(), 0);
      await checkNoTracks();
      await page.locator('header #cast-open').click();
      const cast = page.locator('dialog#cast-dialog');
      await cast.waitFor();
      await cast.getByText('La recherche et la diffusion nécessitent le bureau déverrouillé.').waitFor();
      for (const id of ['file', 'discover', 'device', 'consent', 'start']) {
        const control = cast.locator('#cast-' + id);
        await control.waitFor();
        assert.ok(await control.isDisabled(), 'Commande active dans l’aperçu : ' + id);
      }
      for (const id of ['file', 'device']) {
        const choices = cast.locator('#cast-' + id);
        assert.equal(await choices.inputValue(), '');
        assert.equal(await choices.locator('option:not([value=""])').count(), 0);
      }
      assert.equal(await cast.locator('#cast-duration option[value="720"]').count(), 0);
      for (const duration of [30, 180]) {
        assert.equal(await cast.locator(`#cast-duration option[value="${duration}"]`).count(), 1);
      }
      assert.equal(await cast.locator('#cast-consent').isChecked(), false);
      for (const id of ['page', 'play', 'pause', 'stop', 'volume', 'seek']) {
        assert.equal(await cast.locator('#cast-' + id).count(), 0);
      }
      assert.ok(await cast.evaluate(el => el.scrollWidth <= el.clientWidth));
      await checkWidth();
      if (theme === 'dark') await cast.locator('#cast-close').click();
      else await page.keyboard.press('Escape');
      await cast.waitFor({ state: 'hidden' });
      const summary = page.locator('.metadata-filters summary');
      await summary.click();
      const key = page.locator('#metadata-key');
      const value = page.locator('#metadata-value');
      const add = page.locator('#metadata-add');
      const chips = page.locator('.meta-chips button');
      assert.ok(await add.isDisabled());
      await key.fill('codec_name');
      await value.fill('Opus');
      await add.click();
      await page.getByText('Aucun résultat', { exact: true }).waitFor();
      await key.fill('Notes.title');
      await value.fill('Été');
      await add.click();
      assert.equal(await chips.count(), 2);
      await checkWidth();
      await chips.first().click();
      assert.equal(await chips.count(), 1);
      assert.match(await chips.first().innerText(), /Notes.title/);
      await page.locator('#metadata-reset').click();
      await page.getByText('Votre espace est vide', { exact: true }).waitFor();
      assert.equal(await chips.count(), 0);
      assert.equal(await key.inputValue(), '');
      assert.equal(await value.inputValue(), '');
      assert.equal(await page.locator('#metadata-search, #metadata-probe').count(), 0);
      await summary.click();
      await checkWidth();
    }
    await button('Récents').click();
    await page.getByText('Aucun fichier récent', { exact: true }).waitFor();
    await button('Voir mes fichiers').click();
    for (const pressed of ['true','false']) {
      await page.locator('.sort').click();
      assert.equal(await page.locator('.sort').getAttribute('aria-pressed'),pressed);
    }
    const search = page.getByRole('searchbox', { name: 'Rechercher' });
    await search.fill('exemple');
    assert.equal(await search.inputValue(), 'exemple');
    await search.clear();
    for (const label of ['Dossiers', 'Vidéos uniquement', 'Fichiers', 'Tous']) {
      const filter = button(label);
      await filter.click();
      if (await filter.getAttribute('aria-pressed') !== null) {
        assert.equal(await filter.getAttribute('aria-pressed'), 'true');
      }
      if (label === 'Vidéos uniquement') {
        const empty = page.getByText('Aucun résultat');
        await empty.waitFor();
        await button('Effacer les filtres').click();
        await empty.waitFor({ state: 'hidden' });
        if (await button('Tous').getAttribute('aria-pressed') !== null) {
          assert.equal(await button('Tous').getAttribute('aria-pressed'), 'true');
        }
      }
    }
    await button('Importer').waitFor();
    await checkEmptyActions(true);
    await button('Actualiser').waitFor();
    await button('Nouveau dossier').click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.getByLabel('Nom du dossier').fill('Documents');
    await page.getByText('Fonctions natives indisponibles').filter({ visible: true }).first().waitFor();
    assert.ok(await button('Créer').isDisabled());
    await checkWidth();
    await button('Annuler').click();
    await dialog.waitFor({ state: 'hidden' });
    const nav = page.locator('nav');
    for (const name of ['Images', 'Musique', 'Vidéos', 'Documents']) {
      const category = nav.getByRole('button', { name, exact: true });
      await category.click();
      await checkNoTracks();
      await page.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
      await checkWidth();
      await search.fill('exemple');
      await page.getByText('Aucun résultat', { exact: true }).waitFor();
      await button('Effacer les filtres').click();
      assert.equal(await search.inputValue(), '');
      await page.getByText('Cette catégorie est vide', { exact: true }).waitFor();
      assert.equal(await category.getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('.list .row').count(), 0);
      assert.equal(await page.locator('dialog[aria-labelledby="detail-title"][open]').count(), 0);
    }
    const sharing = nav.getByRole('button', { name: 'Partage', exact: true });
    const checkSharing = async () => {
      await sharing.click();
      const section = page.locator('main section');
      await section.getByRole('heading', { name: 'Partage', level: 1 }).waitFor();
      await section.getByText('Aperçu web · Fonctions natives indisponibles').waitFor();
      assert.equal(await sharing.getAttribute('aria-pressed'), 'true');
      assert.equal(await section.locator('button, input, textarea, select, .share, .share-space, .share-member').count(), 0);
      assert.equal(await search.count(), 0);
      assert.equal(await page.locator('#share-file, #share-attach, .share-media, #share-player').count(), 0);
      await checkWidth();
    };
    await checkSharing();
    await nav.getByRole('button', { name: 'Mon Drive', exact: true }).click();
    assert.equal(await sharing.getAttribute('aria-pressed'), 'false');
    await button('Importer').waitFor();
    await checkEmptyActions(true);
    await checkSharing();
    await button('S3').click();
    assert.equal(await sharing.getAttribute('aria-pressed'), 'false');
    const emptyS3 = page.getByText('Aucune copie S3', {exact:true});
    await emptyS3.waitFor();
    await checkEmptyActions(false);
    await search.fill('exemple');
    await page.getByText('Aucun résultat').waitFor();
    const scope = page.getByText('Recherche dans tous les dossiers S3 de la sélection');
    await scope.waitFor();
    await checkWidth();
    await button('Racine S3').click();
    await emptyS3.waitFor();
    await scope.waitFor({ state: 'hidden' });
    assert.equal(await search.inputValue(), '');
    assert.equal(await button('Remonter d’un niveau').count(), 0);
    assert.equal(await page.locator('.list .row').count(), 0);
    await button('Dossiers').click();
    await page.getByText('Aucun résultat').waitFor();
    assert.equal(await button('Dossiers').getAttribute('aria-pressed'), 'true');
    await button('Racine S3').click();
    await emptyS3.waitFor();
    assert.equal(await button('Tous').getAttribute('aria-pressed'), 'true');
    await button('Vidéos uniquement').click();
    await button('Effacer les filtres').click();
    await emptyS3.waitFor();
    await checkEmptyActions(false);
    assert.equal(await button('S3').getAttribute('aria-pressed'), 'true');
    await checkWidth();
    await button('Voir mes fichiers').click();
    await button('Importer').waitFor();
    await checkEmptyActions(true);
    assert.deepEqual(apiCalls, []);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Aperçu web validé à ${width} × ${height}`);
  }
} finally {
  await browser.close();
}
