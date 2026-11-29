import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createClip,
  createProject,
  createScene,
  createStory,
  listClipsInNarrativeOrder,
  prisma,
  transitionClipStatus,
} from '../dist/index.js';
import { disconnect, resetDatabase } from './helpers.mjs';

test.after(async () => disconnect());
test.before(async () => resetDatabase());

/**
 * Estrutura:
 *   Projeto — História 1 (índice 1): Cena 1 (k1, k2), Cena 2 (k3)
 *           — História 2 (índice 2): Cena 1 (k4)
 */
async function makeTwoStories() {
  const project = await createProject({ name: `Ordem-${Date.now()}-${Math.random()}` });

  const h1 = await createStory(project.id, { title: 'H1' });
  const h1c1 = await createScene(h1.id, { title: 'H1-C1' });
  const h1c2 = await createScene(h1.id, { title: 'H1-C2' });
  const k1 = await createClip(h1c1.id, { prompt: 'k1' });
  const k2 = await createClip(h1c1.id, { prompt: 'k2' });
  const k3 = await createClip(h1c2.id, { prompt: 'k3' });

  const h2 = await createStory(project.id, { title: 'H2' });
  const h2c1 = await createScene(h2.id, { title: 'H2-C1' });
  const k4 = await createClip(h2c1.id, { prompt: 'k4' });

  return { project, h1, h1c1, h1c2, h2, h2c1, k1, k2, k3, k4 };
}

test('ordem narrativa: (story.index, scene.index, narrativePosition)', async () => {
  const { k1, k2, k3, k4 } = await makeTwoStories();

  const lista = await listClipsInNarrativeOrder();
  const doProjeto = lista.filter((c) =>
    [k1.id, k2.id, k3.id, k4.id].includes(c.id),
  );

  // Esperado: k1, k2 (história 1, cena 1), k3 (história 1, cena 2), k4 (história 2).
  assert.deepEqual(
    doProjeto.map((c) => c.id),
    [k1.id, k2.id, k3.id, k4.id],
  );

  // Os metadados de ordenação acompanham cada clip:
  assert.deepEqual(
    doProjeto.map((c) => [c.scene.story.index, c.scene.index, c.narrativePosition]),
    [
      [1, 1, 1],
      [1, 1, 2],
      [1, 2, 1],
      [2, 1, 1],
    ],
  );
});

test('a ordem de conclusão da geração NUNCA altera a ordem narrativa', async () => {
  const { k1, k2, k3, k4 } = await makeTwoStories();

  const antes = (
    await listClipsInNarrativeOrder()
  ).filter((c) => [k1.id, k2.id, k3.id, k4.id].includes(c.id));

  // Conclui FORA de ordem: o último narrativo termina primeiro.
  await transitionClipStatus(k4.id, 'QUEUED');
  await transitionClipStatus(k4.id, 'GENERATING');
  await transitionClipStatus(k4.id, 'GENERATED');
  await transitionClipStatus(k3.id, 'QUEUED');
  await transitionClipStatus(k3.id, 'GENERATING');
  await transitionClipStatus(k3.id, 'FAILED');
  await transitionClipStatus(k1.id, 'QUEUED');

  // Toca em timestamps (updatedAt muda a cada gravação; createdAt reescrito).
  const agora = new Date('2030-01-01T00:00:00Z');
  await prisma.clip.update({ where: { id: k4.id }, data: { createdAt: agora } });
  await prisma.clip.update({ where: { id: k1.id }, data: { createdAt: agora } });
  await prisma.clip.update({ where: { id: k2.id }, data: { createdAt: new Date('2031-01-01T00:00:00Z') } });

  const depois = (
    await listClipsInNarrativeOrder()
  ).filter((c) => [k1.id, k2.id, k3.id, k4.id].includes(c.id));

  assert.deepEqual(
    depois.map((c) => c.id),
    antes.map((c) => c.id),
    'estado, datas e ordem de conclusão não podem reordenar clips',
  );
});

test('filtros por cena e por história mantêm a ordenação narrativa', async () => {
  const { h1, h1c1, h1c2, k1, k2, k3 } = await makeTwoStories();

  const daCena = await listClipsInNarrativeOrder({ sceneId: h1c1.id });
  assert.deepEqual(
    daCena.filter((c) => [k1.id, k2.id].includes(c.id)).map((c) => c.id),
    [k1.id, k2.id],
  );

  const daHistoria = await listClipsInNarrativeOrder({ storyId: h1.id });
  assert.deepEqual(
    daHistoria.filter((c) => [k1.id, k2.id, k3.id].includes(c.id)).map((c) => c.id),
    [k1.id, k2.id, k3.id],
  );

  // A cena também devolve os seus clips em ordem de posição:
  const cenas = await prisma.scene.findMany({ where: { storyId: h1.id }, orderBy: { index: 'asc' } });
  assert.equal(cenas.length, 2);
});

test('apagar um clip nunca renumera os restantes; nova posição continua do maior existente', async () => {
  const { h1c1, k1, k2 } = await makeTwoStories();

  // Apagar o clip 2 NÃO renumera o clip 1 (imutabilidade das posições).
  await prisma.clip.delete({ where: { id: k2.id } });
  const restante = await prisma.clip.findUnique({ where: { id: k1.id } });
  assert.equal(restante.number, 1);
  assert.equal(restante.narrativePosition, 1);

  // Estratégia append-only: a posição seguinte continua do maior EXISTENTE (1).
  const novo = await createClip(h1c1.id, { prompt: 'novo' });
  assert.equal(novo.number, 2);
  assert.equal(novo.narrativePosition, 2);
});
