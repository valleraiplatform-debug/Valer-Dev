import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createClip,
  createProject,
  createScene,
  createStory,
  prisma,
  transitionClipStatus,
} from '../dist/index.js';
import { disconnect, resetDatabase } from './helpers.mjs';

test.after(async () => disconnect());
test.before(async () => resetDatabase());

async function makeClip() {
  const project = await createProject({ name: `LC-${Date.now()}-${Math.random()}` });
  const story = await createStory(project.id, { title: 'H' });
  const scene = await createScene(story.id, { title: 'C' });
  return createClip(scene.id, { prompt: 'p' });
}

test('ciclo completo: PENDING → QUEUED → GENERATING → GENERATED → (regeneração) QUEUED', async () => {
  const clip = await makeClip();
  assert.equal(clip.status, 'PENDING');

  await transitionClipStatus(clip.id, 'QUEUED');
  await transitionClipStatus(clip.id, 'GENERATING');
  await transitionClipStatus(clip.id, 'GENERATED');

  const regenerado = await transitionClipStatus(clip.id, 'QUEUED');
  assert.equal(regenerado.status, 'QUEUED');
});

test('ciclo de falha: GENERATING → FAILED → QUEUED (regeneração)', async () => {
  const clip = await makeClip();
  await transitionClipStatus(clip.id, 'QUEUED');
  await transitionClipStatus(clip.id, 'GENERATING');
  await transitionClipStatus(clip.id, 'FAILED');
  const deNovo = await transitionClipStatus(clip.id, 'QUEUED');
  assert.equal(deNovo.status, 'QUEUED');
});

test('transições ilegais são recusadas', async () => {
  const clip = await makeClip();

  // PENDING → GENERATING: tem de passar por QUEUED.
  await assert.rejects(() => transitionClipStatus(clip.id, 'GENERATING'), /Transição inválida/);

  // QUEUED → GENERATED: tem de passar por GENERATING.
  await transitionClipStatus(clip.id, 'QUEUED');
  await assert.rejects(() => transitionClipStatus(clip.id, 'GENERATED'), /Transição inválida/);

  // clip inexistente.
  await assert.rejects(() => transitionClipStatus('clip-inexistente', 'QUEUED'), /Transição inválida/);
});

test('transições concorrentes para o mesmo estado: exatamente uma é aplicada', async () => {
  const clip = await makeClip();
  await transitionClipStatus(clip.id, 'QUEUED');

  const [r1, r2] = await Promise.allSettled([
    transitionClipStatus(clip.id, 'GENERATING'),
    transitionClipStatus(clip.id, 'GENERATING'),
  ]);

  const ok = [r1, r2].filter((r) => r.status === 'fulfilled');
  const fail = [r1, r2].filter((r) => r.status === 'rejected');
  assert.equal(ok.length, 1, 'só uma transição QUEUED→GENERATING pode ter sucesso');
  assert.equal(fail.length, 1);

  const atual = await prisma.clip.findUnique({ where: { id: clip.id } });
  assert.equal(atual.status, 'GENERATING');
});

test('nenhuma transição altera number nem narrativePosition (ordem narrativa intocável)', async () => {
  const clip = await makeClip();
  const antes = { number: clip.number, narrativePosition: clip.narrativePosition };

  for (const alvo of ['QUEUED', 'GENERATING', 'FAILED']) {
    try {
      await transitionClipStatus(clip.id, alvo);
    } catch {
      /* estado atual pode não permitir — irrelevante para o teste */
    }
  }

  const depois = await prisma.clip.findUnique({ where: { id: clip.id } });
  assert.equal(depois.number, antes.number);
  assert.equal(depois.narrativePosition, antes.narrativePosition);
});
