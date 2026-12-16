import assert from 'node:assert/strict';
import test from 'node:test';
import { remuxMime, tracks } from '../../ui/tracks.ts';

test('garder les indices globaux FFprobe et les tags des pistes audio et de sous-titres', () => {
  const streams = [
    { index: 0, codec_type: 'video', codec_name: 'h264' },
    { index: 2, codec_type: 'audio', tags: { language: 'fra', title: 'Version française' } },
    { index: 3, codec_type: 'attachment' },
    { index: 5, codec_type: 'subtitle', tags: { language: 'eng', title: 'English SDH' } },
    { index: 8, codec_type: 'audio' }
  ];
  assert.deepEqual(tracks({ FFprobe: { streams } }), [
    { index: 2, type: 'audio', language: 'fra', title: 'Version française' },
    { index: 5, type: 'subtitle', language: 'eng', title: 'English SDH' },
    { index: 8, type: 'audio', language: '', title: '' }
  ]);
});

test('ignorer les champs absents, indices invalides et métadonnées étrangères', () => {
  for (const metadata of [undefined, {}, { FFprobe: null }, { FFprobe: { streams: {} } },
    { Other: { streams: [{ index: 0, codec_type: 'audio' }] } }]) {
    assert.deepEqual(tracks(metadata), []);
  }
  const streams = [null, {}, ...[-1, 0.5, '2', Number.MAX_SAFE_INTEGER + 1]
    .map(index => ({ index, codec_type: 'audio' })),
    { index: 0, codec_type: 'subtitle', tags: { language: 1, title: [] } }];
  assert.deepEqual(tracks({ FFprobe: { streams } }), [
    { index: 0, type: 'subtitle', language: '', title: '' }
  ]);
});

test('distinguer les types MIME des sorties de remuxage vidéo et audio', () => {
  assert.equal(remuxMime('film.h264.MKV'), 'video/mp4');
  assert.equal(remuxMime('film.m4v'), 'video/mp4');
  assert.equal(remuxMime('film.MP4'), 'video/mp4');
  assert.equal(remuxMime('film.WebM'), 'video/webm');
  assert.equal(remuxMime('film.OGV'), 'video/ogg');
  assert.equal(remuxMime('chanson.ogg'), 'audio/ogg');
});

import { attachWindow } from '../../web/companion/windows.js';

test('changement rapide, synchronisation, silence et libération de la piste déportée', async t => {
  const wait = () => new Promise(resolve => setImmediate(resolve));
  const players = [];
  class Player extends EventTarget {
    currentTime = 0; paused = false; readyState = 4; duration = 500; volume = .7; muted = false;
    after(el) { this.controls = el; }
    pause() { this.paused = true; }
    async play() { this.paused = false; }
    removeAttribute() {}
    load() { this.released = true; }
    set src(_) { players.push(this); queueMicrotask(() => this.onloadedmetadata?.()); }
  }
  globalThis.Audio = Player;
  globalThis.document = {createElement: () => ({
    append(...buttons) { this.buttons = buttons; }, remove() { this.removed = true; }, setAttribute() {}
  })};
  t.after(() => { delete globalThis.Audio; delete globalThis.document; });
  const media = new Player();
  const calls = [];
  const failures = [];
  const fail = message => failures.push(message);
  const bytes = new Uint8Array([1]);
  const old = Promise.withResolvers();
  const stop = attachWindow(media, () => old.promise, fail);
  await wait();
  stop();
  const close = attachWindow(media, async start => {
    calls.push(start);
    if(start === 420) throw Error();
    return bytes;
  }, fail);
  media.currentTime = 300;
  old.resolve(bytes);
  await wait();
  assert.deepEqual(calls, [300]);
  assert.equal(players.length, 1);
  const node = players[0];
  assert.equal(node.volume, .7);
  assert.equal(media.muted, true);
  media.controls.buttons[0].onclick();
  assert.equal(node.muted, true);
  media.currentTime = 402;
  media.dispatchEvent(new Event('timeupdate'));
  await wait();
  media.dispatchEvent(new Event('timeupdate'));
  assert.deepEqual(calls, [300,420]);
  assert.equal(node.currentTime, 102);
  assert.equal(node.paused, false);
  assert.deepEqual(failures, []);
  close();
  assert.equal(media.muted, true);
  assert.ok(node.paused && node.released && media.controls.removed);
});
