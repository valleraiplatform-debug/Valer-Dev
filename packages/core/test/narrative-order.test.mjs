import test from 'node:test';
import assert from 'node:assert/strict';

import { compareNarrativeOrder, sortClipsByNarrativeOrder } from '../dist/index.js';

test('a ordem narrativa é independente da ordem de conclusão da geração', () => {
  const ordemNarrativa = [
    { clipId: 'c1', sceneIndex: 1, narrativePosition: 1 },
    { clipId: 'c2', sceneIndex: 1, narrativePosition: 2 },
    { clipId: 'c3', sceneIndex: 2, narrativePosition: 1 },
  ];

  // Simula conclusões fora de ordem: o último clip narrativo termina primeiro.
  const concluidos = [ordemNarrativa[2], ordemNarrativa[1], ordemNarrativa[0]];

  const ordenados = sortClipsByNarrativeOrder(concluidos);
  assert.deepEqual(
    ordenados.map((c) => c.clipId),
    ['c1', 'c2', 'c3'],
  );
});

test('cenas anteriores precedem sempre cenas posteriores', () => {
  const a = { clipId: 'a', sceneIndex: 1, narrativePosition: 9 };
  const b = { clipId: 'b', sceneIndex: 2, narrativePosition: 1 };
  assert.ok(compareNarrativeOrder(a, b) < 0);
  assert.ok(compareNarrativeOrder(b, a) > 0);
});

test('dentro da mesma cena, a posição narrativa decide', () => {
  const a = { clipId: 'a', sceneIndex: 3, narrativePosition: 1 };
  const b = { clipId: 'b', sceneIndex: 3, narrativePosition: 2 };
  assert.ok(compareNarrativeOrder(a, b) < 0);
  assert.equal(compareNarrativeOrder(a, a), 0);
});

test('sortClipsByNarrativeOrder não muta o array de origem', () => {
  const origem = [
    { clipId: 'x', sceneIndex: 2, narrativePosition: 1 },
    { clipId: 'y', sceneIndex: 1, narrativePosition: 1 },
  ];
  const copia = [...origem];
  sortClipsByNarrativeOrder(origem);
  assert.deepEqual(origem, copia);
});

test('a história (storyIndex) precede a cena na ordem narrativa', () => {
  const a = { clipId: 'a', storyIndex: 1, sceneIndex: 5, narrativePosition: 1 };
  const b = { clipId: 'b', storyIndex: 2, sceneIndex: 1, narrativePosition: 1 };
  assert.ok(compareNarrativeOrder(a, b) < 0);
  assert.ok(compareNarrativeOrder(b, a) > 0);
});

test('dentro da mesma história, a cena decide; dentro da cena, a posição', () => {
  const lista = [
    { clipId: 'z', storyIndex: 1, sceneIndex: 2, narrativePosition: 1 },
    { clipId: 'y', storyIndex: 1, sceneIndex: 1, narrativePosition: 2 },
    { clipId: 'x', storyIndex: 1, sceneIndex: 1, narrativePosition: 1 },
    { clipId: 'w', storyIndex: 2, sceneIndex: 1, narrativePosition: 9 },
  ];
  assert.deepEqual(
    sortClipsByNarrativeOrder(lista).map((c) => c.clipId),
    ['x', 'y', 'z', 'w'],
  );
});

test('sem storyIndex, o comportamento mantém-se (retrocompatível)', () => {
  const a = { clipId: 'a', sceneIndex: 1, narrativePosition: 2 };
  const b = { clipId: 'b', sceneIndex: 1, narrativePosition: 1 };
  assert.ok(compareNarrativeOrder(a, b) > 0);
  assert.ok(compareNarrativeOrder(b, a) < 0);
});
