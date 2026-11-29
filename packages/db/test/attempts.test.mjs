import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createClip,
  createProject,
  createScene,
  createStory,
  finishClipAttempt,
  getClipAttemptByJobId,
  listClipAttempts,
  prisma,
  startClipAttempt,
} from '../dist/index.js';
import { disconnect, resetDatabase } from './helpers.mjs';

test.after(async () => disconnect());
test.before(async () => resetDatabase());

async function makeClip() {
  const project = await createProject({ name: `AT-${Date.now()}-${Math.random()}` });
  const story = await createStory(project.id, { title: 'H' });
  const scene = await createScene(story.id, { title: 'C' });
  return createClip(scene.id, { prompt: 'p' });
}

test('tentativa USER vs AUTO_RETRY, com sequencial por clip', async () => {
  const clip = await makeClip();

  const a1 = await startClipAttempt(clip.id, {
    trigger: 'USER',
    bullmqJobId: 'job-clip-1:1',
  });
  assert.equal(a1.attempt, 1);
  assert.equal(a1.trigger, 'USER');
  assert.equal(a1.status, null); // em curso
  assert.ok(a1.finishedAt === null);

  const a2 = await startClipAttempt(clip.id, { trigger: 'AUTO_RETRY' });
  assert.equal(a2.attempt, 2);
  assert.equal(a2.trigger, 'AUTO_RETRY');

  const historico = await listClipAttempts(clip.id);
  assert.deepEqual(
    historico.map((a) => [a.attempt, a.trigger]),
    [[1, 'USER'], [2, 'AUTO_RETRY']],
  );
});

test('jobId duplicado é recusado — retries do BullMQ nunca duplicam registos', async () => {
  const clip = await makeClip();
  await startClipAttempt(clip.id, {
    trigger: 'USER',
    bullmqJobId: 'job-unico:1',
  });

  await assert.rejects(
    () =>
      startClipAttempt(clip.id, { trigger: 'USER', bullmqJobId: 'job-unico:1' }),
    /Unique constraint/,
  );

  const encontrada = await getClipAttemptByJobId('job-unico:1');
  assert.equal(encontrada.attempt, 1);
  assert.equal(await getClipAttemptByJobId('job-inexistente'), null);
});

test('fecho de tentativa: GENERATED com finishedAt; refecho é no-op', async () => {
  const clip = await makeClip();
  const attempt = await startClipAttempt(clip.id, { trigger: 'USER' });

  const alteradas = await finishClipAttempt(attempt.id, {
    status: 'GENERATED',
  });
  assert.equal(alteradas, 1);

  const fechada = await prisma.clipAttempt.findUnique({
    where: { id: attempt.id },
  });
  assert.equal(fechada.status, 'GENERATED');
  assert.ok(fechada.finishedAt instanceof Date);

  // Tentativa fechada nunca é reescrita — histórico imutável.
  const segundoFecho = await finishClipAttempt(attempt.id, {
    status: 'FAILED',
    error: 'não deveria aplicar',
  });
  assert.equal(segundoFecho, 0);

  const intacta = await prisma.clipAttempt.findUnique({
    where: { id: attempt.id },
  });
  assert.equal(intacta.status, 'GENERATED');
  assert.equal(intacta.error, null);
});

test('fecho com erro: FAILED + mensagem do provider', async () => {
  const clip = await makeClip();
  const attempt = await startClipAttempt(clip.id, { trigger: 'USER' });

  await finishClipAttempt(attempt.id, {
    status: 'FAILED',
    error: 'provider indisponível: nenhum fornecedor configurado',
  });

  const fechada = await prisma.clipAttempt.findUnique({
    where: { id: attempt.id },
  });
  assert.equal(fechada.status, 'FAILED');
  assert.match(fechada.error, /provider indisponível/);
});
