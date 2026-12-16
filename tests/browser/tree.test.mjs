import assert from 'node:assert/strict';
import test from 'node:test';
import { remoteParent, visibleRemote } from '../../ui/tree.ts';

const folder = { id: 'a', name: 'Album', parent: '', copied: true, folder: true, destination: 'first' };
const file = { ...folder, id: 'b', name: 'Photo.png', parent: folder.id, folder: false };

test('un fichier copié reste dans son dossier sur la même destination', () => {
  const index = new Map([[folder.id, folder], [file.id, file]]);
  assert.equal(remoteParent(file, index), folder.id);
  assert.ok(visibleRemote(file, index, folder.id, ''));
  assert.ok(!visibleRemote(file, index, '', '  '));
  assert.ok(!visibleRemote(folder, index, folder.id, ''));
});

test('un dossier copié vide reste accessible à la racine', () => {
  const index = new Map([[folder.id, folder]]);
  assert.ok(visibleRemote(folder, index, '', ''));
  assert.ok(![...index.values()].some(e => visibleRemote(e, index, folder.id, '')));
});

test('un parent absent, non copié, fichier ou sur une autre destination ne masque pas la copie', () => {
  for (const parent of [undefined, { ...folder, copied: false }, { ...folder, folder: false },
    { ...folder, destination: 'second' }]) {
    const index = new Map([[file.id, file]]);
    if (parent) index.set(parent.id, parent);
    assert.equal(remoteParent(file, index), '');
    assert.ok(visibleRemote(file, index, '', ''));
    assert.ok(!visibleRemote(file, index, folder.id, ''));
  }
});

test('la recherche traverse les dossiers mais ignore les entrées en attente', () => {
  const index = new Map([[folder.id, folder], [file.id, file]]);
  assert.ok(visibleRemote(file, index, '', '  PHoTo  '));
  assert.ok(visibleRemote(folder, index, file.parent, 'alb'));
  assert.ok(!visibleRemote(file, index, folder.id, 'album'));
  for (const item of [folder, file]) {
    const pending = { ...item, copied: false };
    assert.ok(!visibleRemote(pending, index, item.parent, ''));
    assert.ok(!visibleRemote(pending, index, '', item.name));
  }
});
