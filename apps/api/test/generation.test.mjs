import test from 'node:test';
import assert from 'node:assert/strict';

import { Queue } from 'bullmq';
import { QUEUE_NAMES, redisConnectionOptions } from '@valer/core';
import { clipGenerationJobId, prisma } from '@valer/db';
import {
  startServer,
  resetDatabase,
  closeServer,
  post,
  get,
  makeFixture,
} from './helpers.mjs';

const { server, base } = startServer();
test.before(async () => resetDatabase());
test.after(async () => {
  // Fecha TODOS os recursos: fila de inspeção (Redis), servidor da API,
  // fila da API, cliente Redis da API e Prisma — sem processos pendentes.
  await inspectQueue.close();
  await closeServer(server);
});

// Fila de inspeção (mesma fila BullMQ, ligação própria do teste).
const inspectQueue = new Queue(QUEUE_NAMES.clipGeneration, {
  connection: redisConnectionOptions(process.env.REDIS_URL ?? 'redis://localhost:6379'),
});

/** 2. Serviço de geração — requestGeneration com fila injetável. */
const { requestGeneration } = await import('../dist/service/generation.js');
const { publishPendingOutbox } = await import('../dist/service/outbox.js');

test('POST /clips/:id/generate: QUEUED + tentativa USER + job na fila com jobId estável', async () => {
  const { clip } = await makeFixture(base);

  const res = await post(base, `/clips/${clip.id}/generate`);
  assert.equal(res.status, 202);
  const corpo = await res.json();
  assert.equal(corpo.status, 'QUEUED');
  assert.equal(corpo.attempt.attempt, 1);
  assert.equal(corpo.attempt.trigger, 'USER');
  assert.equal(corpo.jobId, clipGenerationJobId(clip.id, 1));

  // Clip ficou QUEUED na DB; tentativa registada com bullmqJobId.
  const naDb = await prisma.clip.findUnique({ where: { id: clip.id } });
  assert.equal(naDb.status, 'QUEUED');
  const attempt = await prisma.clipAttempt.findFirst({
    where: { clipId: clip.id },
  });
  assert.equal(attempt.bullmqJobId, clipGenerationJobId(clip.id, 1));

  // O job existe REALMENTE na fila BullMQ (Redis).
  const job = await inspectQueue.getJob(corpo.jobId);
  assert.ok(job, 'job deve existir na fila');
  assert.equal(job.data.clipId, clip.id);
  assert.equal(job.data.attempt, 1);
  assert.equal(job.data.narrativePosition, clip.narrativePosition);
});

test('pedido repetido enquanto QUEUED → 409; sem nova tentativa nem job duplicado', async () => {
  const { clip } = await makeFixture(base);

  const primeira = await post(base, `/clips/${clip.id}/generate`);
  assert.equal(primeira.status, 202);

  const repetido = await post(base, `/clips/${clip.id}/generate`);
  assert.equal(repetido.status, 409);
  assert.match((await repetido.json()).error, /duplicada/);

  const attempts = await prisma.clipAttempt.count({ where: { clipId: clip.id } });
  assert.equal(attempts, 1);
  const job = await inspectQueue.getJob(clipGenerationJobId(clip.id, 1));
  assert.ok(job);
  const repetidos = await inspectQueue.getJobs();
  assert.equal(
    repetidos.filter((j) => j.data.clipId === clip.id).length,
    1,
    'exatamente um job por tentativa',
  );
});

test('pedidos simultâneos: exatamente um 202; os restantes 409; 1 tentativa; 1 job', async () => {
  const { clip } = await makeFixture(base);

  const resultados = await Promise.all(
    Array.from({ length: 5 }, () => post(base, `/clips/${clip.id}/generate`)),
  );
  const statuses = resultados.map((r) => r.status).sort();
  assert.deepEqual(statuses, [202, 409, 409, 409, 409]);

  const attempts = await prisma.clipAttempt.findMany({
    where: { clipId: clip.id },
  });
  assert.equal(attempts.length, 1);
  const job = await inspectQueue.getJob(clipGenerationJobId(clip.id, 1));
  assert.ok(job);
});

test('recuperação: falha na publicação → evento PENDING no outbox; dispatcher recupera', async () => {
  const { clip } = await makeFixture(base);

  // Injeção de falha REAL no limite da fila (nenhuma publicação acontece).
  const brokenQueue = {
    add: async () => {
      throw new Error('redis indisponível');
    },
  };

  // Commit PostgreSQL durável; publicação falhou → published:false (nunca
  // apresentado como publicado com sucesso).
  const resultado = await requestGeneration(clip.id, brokenQueue);
  assert.equal(resultado.status, 'QUEUED');
  assert.equal(resultado.published, false);
  assert.equal(resultado.jobId, clipGenerationJobId(clip.id, 1));

  // Clip mantém-se QUEUED (aceite durável, publicação pendente).
  const naDb = await prisma.clip.findUnique({ where: { id: clip.id } });
  assert.equal(naDb.status, 'QUEUED');

  // Tentativa 1 intacta (em curso); evento PENDING com o erro registado.
  const attempt1 = await prisma.clipAttempt.findFirst({
    where: { clipId: clip.id },
  });
  assert.equal(attempt1.status, null);
  assert.equal(attempt1.finishedAt, null);
  const evento = await prisma.generationOutbox.findUnique({
    where: { jobId: resultado.jobId },
  });
  assert.equal(evento.status, 'PENDING');
  assert.match(evento.lastError, /redis indisponível/);

  // Recuperação pelo dispatcher → evento PUBLISHED, job real na fila.
  const summary = await publishPendingOutbox(50, inspectQueue);
  assert.equal(summary.published, 1);
  assert.ok(await inspectQueue.getJob(clipGenerationJobId(clip.id, 1)));
  assert.equal(
    (
      await prisma.generationOutbox.findUnique({
        where: { jobId: resultado.jobId },
      })
    ).status,
    'PUBLISHED',
  );

  // Enquanto QUEUED (sem worker), novo pedido → 409; histórico sem duplicação.
  const duplicado = await post(base, `/clips/${clip.id}/generate`);
  assert.equal(duplicado.status, 409);
  const historico = await prisma.clipAttempt.findMany({
    where: { clipId: clip.id },
  });
  assert.equal(historico.length, 1);
});

test('regeneração após GENERATED (via transição real da máquina de estados) cria tentativa nova', async () => {
  const { clip } = await makeFixture(base);

  // 1.ª geração: QUEUED. Simula o worker: QUEUED → GENERATING → GENERATED.
  await post(base, `/clips/${clip.id}/generate`);
  await prisma.clip.updateMany({
    where: { id: clip.id, status: 'QUEUED' },
    data: { status: 'GENERATING' },
  });
  await prisma.clip.updateMany({
    where: { id: clip.id, status: 'GENERATING' },
    data: { status: 'GENERATED' },
  });

  const res = await post(base, `/clips/${clip.id}/generate`);
  assert.equal(res.status, 202);
  const corpo = await res.json();
  assert.equal(corpo.attempt.attempt, 2);

  const historico = await prisma.clipAttempt.findMany({
    where: { clipId: clip.id },
    orderBy: { attempt: 'asc' },
  });
  assert.deepEqual(
    historico.map((a) => a.bullmqJobId),
    [clipGenerationJobId(clip.id, 1), clipGenerationJobId(clip.id, 2)],
  );
});

test('generate em clip inexistente → 404', async () => {
  const res = await post(base, '/clips/nao-existe/generate');
  assert.equal(res.status, 404);
});

test('corpo JSON inválido → 400; rota desconhecida → 404', async () => {
  const res = await fetch(`${base}/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{isto não é json',
  });
  assert.equal(res.status, 400);

  const rota = await get(base, '/rota/inexistente');
  assert.equal(rota.status, 404);
});
