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
      if (command === 'cast_discover') return [{ id: 'tv', name: 'Salon', protocol: 'DLNA' }];
      if (command === 'cast_start') cast.state = 'playing';
      if (command === 'cast_control') cast.state = { pause: 'paused', play: 'playing', stop: 'stopped' }[args.action];
      if (command === 'cast_status') return { state: cast.state, system: cast.system };
    };
  });
  const control = id => page.locator('#cast-' + id);
  const calls = command => page.evaluate(name => window.cast.calls.filter(([cmd]) => cmd === name), command);
  const state = value => page.locator('#cast-controls[data-state="' + value + '"]').waitFor();
  const stopped = () => control('controls').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Déverrouiller' }).click();
  async function start(minutes) {
    await control('open').click();
    assert.equal(await control('duration').inputValue(), '30');
    assert.equal(await control('consent').isChecked(), false);
    await control('file').selectOption('media');
    await control('discover').click();
    await control('device').selectOption('tv');
    await control('consent').check();
    await control('duration').selectOption(String(minutes));
    assert.ok(await control('start').isDisabled());
    await control('consent').check();
    await control('start').click();
    await control('system').waitFor();
    assert.deepEqual((await calls('cast_start')).at(-1)[1],
      { id: 'media', device: 'tv', page: 0, consent: true, minutes });
    assert.ok(await control('dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
    await control('close').click();
    await state('playing');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await start(720);
  const history = await page.evaluate(() => window.cast.calls.map(([cmd]) => cmd));
  assert.ok(history.indexOf('cast_status') > history.indexOf('cast_start'));
  await page.evaluate(() => Object.assign(window.cast, { state: 'paused', system: true }));
  await page.clock.fastForward(1600);
  await state('paused');
  await control('open').click();
  assert.match(await control('system').innerText(), /commandes multimédias du système sont disponibles/);
  await control('close').click();
  await control('toggle').click();
  await state('playing');
  await control('toggle').click();
  await state('paused');
  await control('stop-quick').click();
  await stopped();
  assert.deepEqual((await calls('cast_control')).map(([,args]) => args.action), ['play', 'pause', 'stop']);
  await start(180);
  await page.evaluate(() => { window.cast.state = 'expired'; });
  await page.clock.fastForward(1600);
  await stopped();
  await start(720);
  await page.clock.fastForward(720 * 60000);
  await stopped();
  const count = (await calls('cast_status')).length;
  await page.clock.fastForward(4000);
  assert.equal((await calls('cast_status')).length, count);
  await control('open').click();
  assert.equal(await control('duration').inputValue(), '30');
  assert.equal(await control('consent').isChecked(), false);
  assert.equal((await calls('cast_start')).length, 3);
  console.log('Diffusion simulée, commandes et expiration OK', width);
}
