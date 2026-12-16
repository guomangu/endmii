import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch();
try {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, locale: 'fr-FR' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', { name, exact: true });
    const checkWidth = async () => assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `Débordement horizontal à ${width}px`
    );
    await page.goto('http://127.0.0.1:1420/');
    await page.getByText('Aperçu web').filter({ visible: true }).first().waitFor();
    await checkWidth();
    const search = page.getByRole('searchbox', { name: 'Rechercher' });
    await search.fill('exemple');
    assert.equal(await search.inputValue(), 'exemple');
    await search.clear();
    for (const label of ['Dossiers', 'Vidéos', 'Fichiers', 'Tous']) {
      const filter = button(label);
      await filter.click();
      if (await filter.getAttribute('aria-pressed') !== null) {
        assert.equal(await filter.getAttribute('aria-pressed'), 'true');
      }
      if (label === 'Vidéos') {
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
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Aperçu web validé à ${width} × ${height}`);
  }
} finally {
  await browser.close();
}
