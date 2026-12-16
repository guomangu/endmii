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
