import assert from 'node:assert/strict';
import test from 'node:test';
import { flatten, matchesMetadata } from '../../ui/metadata.ts';

const tags = {
  Probe: { streams: [{ codec_name: 'Opus', index: 0 }, { codec_name: 'VP9' }] },
  Notes: { title: 'Été 2025', checked: false, extra: null, keys: [], fields: {} }
};

test('conserver les groupes, les positions de tableau et les valeurs vides dans l’ordre source', () => {
  assert.deepEqual(flatten(tags), [
    { group: 'Probe', key: 'streams[0].codec_name', value: 'Opus' },
    { group: 'Probe', key: 'streams[0].index', value: '0' },
    { group: 'Probe', key: 'streams[1].codec_name', value: 'VP9' },
    { group: 'Notes', key: 'title', value: 'Été 2025' },
    { group: 'Notes', key: 'checked', value: 'false' },
    { group: 'Notes', key: 'extra', value: 'null' },
    { group: 'Notes', key: 'keys', value: '[]' },
    { group: 'Notes', key: 'fields', value: '{}' }
  ]);
});

test('combiner les critères par ET avec groupe, chemin ou sous-chaîne sans distinction de casse', () => {
  const criteria = [
    { key: ' PROBE.streams[0].CODEC_NAME ', value: ' opU ' },
    { key: 'streams[1].codec_name', value: 'vp9' },
    { key: 'NOTES', value: 'ÉTÉ' }
  ];
  assert.ok(matchesMetadata(tags, criteria));
  assert.ok(!matchesMetadata(tags, [...criteria, { key: 'title', value: '2026' }]));
  assert.ok(!matchesMetadata(tags, [{ key: 'streams[0]', value: 'VP9' }]));
});

test('accepter une clé ou une valeur seule et distinguer les fichiers sans métadonnées', () => {
  assert.ok(matchesMetadata(tags, [{ key: '', value: 'opus' }, { key: 'index', value: '' }]));
  assert.deepEqual(flatten(), []);
  assert.ok(matchesMetadata(undefined, []));
  assert.ok(!matchesMetadata(undefined, [{ key: 'title', value: '' }]));
});
