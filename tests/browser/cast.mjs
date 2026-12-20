import assert from 'node:assert/strict';

// Reuse the Linux desktop fixture and its network deny-list.
export async function checkCast(page, width) {
  await page.clock.install();
  await page.evaluate(() => {
    window.cast = { state: 'stopped', system: false, calls: [] };
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      const cast = window.cast;
      if (command === 'unlock') return [{
        id: 'media', parent: '', name: 'exemple.mp4', folder: false, copied: false, size: 12, modified: 0
      }];
      if (command === 's3_destinations') return [];
      cast.calls.push([command, args]);
    };
  });
  const control = id => page.locator('#cast-' + id);
  await page.getByRole('button', { name: 'Déverrouiller' }).click();
  await control('open').click();
  const panel = control('dialog');
  await panel.waitFor();
  assert.equal(await control('title').textContent(), 'Diffusion chiffrée');
  assert.equal(await page.locator('#cast-start,#cast-discover').count(), 0);
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
  await control('close').click();
  await panel.waitFor({state:'hidden'});
  await control('open').click();
  await panel.getByRole('button',{name:'Ouvrir Mon Drive'}).click();
  await panel.waitFor({state:'hidden'});
  const calls = await page.evaluate(() => window.cast.calls.map(([cmd]) => cmd));
  assert.deepEqual(calls.filter(cmd => cmd.startsWith('cast_')), []);
  assert.equal(calls.filter(cmd => cmd === 'open_portable').length, 1);
  console.log('Diffusion chiffrée via Mon Drive OK', width);
}
