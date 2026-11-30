import test from 'node:test';
import assert from 'node:assert/strict';

import { Queue } from 'bullmq';
import { QUEUE_NAMES, redisConnectionOptions } from '@valer/core';
import { prisma } from '@valer/db';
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
  if (stopDispatcher) await stopDispatcher();
  await inspectQueue.close();
  await closeServer(server);
});

// Fila de inspeção (mesma fila BullMQ 'clip-generation', ligação própria).
const inspectQueue = new Queue(QUEUE_NAMES.clipGeneration, {
  connection: redisConnectionOptions(
    process.env.REDIS_URL ?? 'redis://localhost:6379',
  ),
});

// 2. Serviço do outbox — publicação, dispatcher, requeue (fila injetável).
const { requestGeneration } = await import('../dist/service/generation.js');
const {
  publishOutboxEvent,
  publishPendingOutbox,
  requeueFailedOutbox,
  startOutboxDispatcher,
} = await import('../dist/service/outbox.js');

let stopDispatcher = null;

/** Fila que falha sempre — injeção de falha REAL no limite da fila. */
function brokenQueue() {
  return {
    add: async () => {
      throw new Error('redis indisponível');
    },
  };
}

/** Espera ativa limitada por uma condição (usada na simulação de reinício). */
async function waitFor(predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('condição não atingida a tempo');
}

test('1. generate: tentativa + evento outbox criados na MESMA transação PostgreSQL', async () => {
  const { clip, scene } = await makeFixture(base);

  const res = await post(base, `/clips/${clip.id}/generate`);
  assert.equal(res.status, 202);
  const corpo = await res.json();
  assert.equal(corpo.published, true);
  assert.equal(corpo.jobId, `${clip.id}|1`);

  // Tentativa e evento existem em conjunto (mesmo commit), com payload correto.
  const attempt = await prisma.clipAttempt.findFirst({
    where: { clipId: clip.id },
  });
  assert.equal(attempt.attempt, 1);
  const evento = await prisma.generationOutbox.findUnique({
    where: { jobId: corpo.jobId },
  });
  assert.ok(evento);
  assert.equal(evento.clipId, clip.id);
  assert.deepEqual(evento.payload, {
    clipId: clip.id,
    sceneIndex: scene.index,
    narrativePosition: clip.narrativePosition,
    attempt: 1,
  });
  assert.equal(evento.status, 'PUBLISHED'); // fast-path publicou já
  assert.ok(evento.publishedAt);
});

test('2. falha na publicação → 202 published:false; clip QUEUED; evento PENDING; tentativa intacta', async () => {
  const { clip } = await makeFixture(base);

  const resultado = await requestGeneration(clip.id, brokenQueue());
  assert.equal(resultado.status, 'QUEUED');
  assert.equal(resultado.published, false); // NUNCA apresentado como publicado

  // Clip mantém-se QUEUED (aceite durável, publicação pendente).
  const naDb = await prisma.clip.findUnique({ where: { id: clip.id } });
  assert.equal(naDb.status, 'QUEUED');

  // Tentativa intacta (em curso — nada fechado, nada apagado, nada duplicado).
  const attempt = await prisma.clipAttempt.findFirst({
    where: { clipId: clip.id },
  });
  assert.equal(attempt.status, null);
  assert.equal(attempt.finishedAt, null);
  assert.equal(attempt.bullmqJobId, resultado.jobId);

  // Evento PENDING com o erro registado.
  const evento = await prisma.generationOutbox.findUnique({
    where: { jobId: resultado.jobId },
  });
  assert.equal(evento.status, 'PENDING');
  assert.match(evento.lastError, /redis indisponível/);
  assert.equal(evento.attempts, 1);
  assert.equal(evento.publishedAt, null);
});

test('3. recuperação: publishPendingOutbox publica o evento pendente na fila real', async () => {
  const { clip } = await makeFixture(base);
  const resultado = await requestGeneration(clip.id, brokenQueue());
  const jobId = resultado.jobId;

  // Antes: PENDING, job inexistente na fila.
  assert.equal(
    (await prisma.generationOutbox.findUnique({ where: { jobId } })).status,
    'PENDING',
  );
  assert.ok(!(await inspectQueue.getJob(jobId)), 'job não deve existir ainda');

  const summary = await publishPendingOutbox(50, inspectQueue);
  // O outbox pode conter eventos pendentes de outros testes — o que importa
  // é que os NOSSOS tenham sido publicados.
  assert.ok(summary.published >= 1);

  // Depois: PUBLISHED com publishedAt; job REAL na fila com payload correto.
  const evento = await prisma.generationOutbox.findUnique({ where: { jobId } });
  assert.equal(evento.status, 'PUBLISHED');
  assert.ok(evento.publishedAt);
  const job = await inspectQueue.getJob(jobId);
  assert.ok(job);
  assert.equal(job.data.clipId, clip.id);
  assert.equal(job.data.attempt, 1);
});

test('4. publicação repetida não duplica jobs; evento PUBLISHED não é republicado', async () => {
  const { clip } = await makeFixture(base);
  const resultado = await requestGeneration(clip.id);
  const jobId = resultado.jobId;
  assert.equal(resultado.published, true);

  // Segunda passagem: nada pendente; o mesmo jobId na fila é um só job.
  const summary = await publishPendingOutbox(50, inspectQueue);
  assert.equal(summary.processed, 0);

  // Republicação explícita de evento já PUBLISHED → ALREADY (idempotente).
  const evento = await prisma.generationOutbox.findUnique({ where: { jobId } });
  const outcome = await publishOutboxEvent(evento.id, inspectQueue);
  assert.equal(outcome, 'ALREADY');

  // Exatamente UM job na fila para este jobId.
  const jobs = await inspectQueue.getJobs();
  assert.equal(jobs.filter((j) => j.id === jobId).length, 1);
  assert.equal(jobs.filter((j) => j.data.clipId === clip.id).length, 1);
});

test('5. simulação de crash + reinício da API: dispatcher recupera o evento PENDING', async () => {
  const { clip } = await makeFixture(base);

  // Crash simulado: commit PostgreSQL feito, publicação nunca aconteceu.
  const resultado = await requestGeneration(clip.id, brokenQueue());
  const jobId = resultado.jobId;
  assert.equal(resultado.published, false);
  const historicoAntes = await prisma.clipAttempt.findMany({
    where: { clipId: clip.id },
  });

  // "Reinício da API": novo dispatcher arranca e publica imediatamente os
  // PENDING — mesmo processo que a produção faz no boot.
  stopDispatcher = startOutboxDispatcher(50, inspectQueue);
  try {
    const evento = await waitFor(async () => {
      const e = await prisma.generationOutbox.findUnique({ where: { jobId } });
      return e.status === 'PUBLISHED' ? e : null;
    });
    assert.ok(evento.publishedAt);

    // Job real na fila, exatamente um.
    assert.ok(await inspectQueue.getJob(jobId));
    const jobs = await inspectQueue.getJobs();
    assert.equal(jobs.filter((j) => j.data.clipId === clip.id).length, 1);

    // Tentativas históricas preservadas: mesmas linhas, sem duplicação.
    const historicoDepois = await prisma.clipAttempt.findMany({
      where: { clipId: clip.id },
    });
    assert.equal(historicoDepois.length, historicoAntes.length);
    assert.deepEqual(
      historicoDepois.map((a) => a.id).sort(),
      historicoAntes.map((a) => a.id).sort(),
    );
  } finally {
    await stopDispatcher();
    stopDispatcher = null;
  }
});

test('6. esgotar tentativas → FAILED; requeueFailedOutbox volta a torná-lo publicável', async () => {
  const { clip } = await makeFixture(base);
  const resultado = await requestGeneration(clip.id, brokenQueue());
  const jobId = resultado.jobId;
  const evento = await prisma.generationOutbox.findUnique({ where: { jobId } });

  // Esgota OUTBOX_MAX_PUBLISH_ATTEMPTS (5) com a fila falhada.
  // (requestGeneration já consumiu a tentativa 1; restam 4 falhas até FAILED.)
  for (let i = evento.attempts + 1; i <= 5; i++) {
    assert.equal(await publishOutboxEvent(evento.id, brokenQueue()), 'FAILED');
  }
  const falhado = await prisma.generationOutbox.findUnique({
    where: { jobId },
  });
  assert.equal(falhado.status, 'FAILED');
  assert.equal(falhado.attempts, 5);
  assert.match(falhado.lastError, /redis indisponível/);

  // Snapshot das tentativas históricas ANTES da reativação.
  const historicoAntes = JSON.stringify(
    await prisma.clipAttempt.findMany({
      where: { clipId: clip.id },
      orderBy: { attempt: 'asc' },
    }),
  );

  // Operação de re-arranque: FAILED → PENDING (attempts a zero).
  assert.equal(await requeueFailedOutbox(), 1);

  // Reativar FAILED NÃO altera o histórico das ClipAttempt (regra obrigatória).
  const historicoDepois = JSON.stringify(
    await prisma.clipAttempt.findMany({
      where: { clipId: clip.id },
      orderBy: { attempt: 'asc' },
    }),
  );
  assert.equal(historicoDepois, historicoAntes);

  // Agora com a fila real → publicado.
  assert.equal(await publishOutboxEvent(evento.id, inspectQueue), 'PUBLISHED');
  const publicado = await prisma.generationOutbox.findUnique({
    where: { jobId },
  });
  assert.equal(publicado.status, 'PUBLISHED');
  assert.ok(await inspectQueue.getJob(jobId));
});

// ---------- F1: incremento atómico do contador de tentativas ----------

test('F1: duas falhas concorrentes incrementam o contador sem lost update', async () => {
  const { clip } = await makeFixture(base);
  const resultado = await requestGeneration(clip.id, brokenQueue());
  assert.equal(resultado.published, false);
  let evento = await prisma.generationOutbox.findUnique({
    where: { jobId: resultado.jobId },
  });
  assert.equal(evento.attempts, 1);

  // Duas instâncias do dispatcher falham em simultâneo.
  const resultados = await Promise.all([
    publishOutboxEvent(evento.id, brokenQueue()),
    publishOutboxEvent(evento.id, brokenQueue()),
  ]);
  assert.deepEqual(resultados, ['FAILED', 'FAILED']);

  evento = await prisma.generationOutbox.findUnique({
    where: { jobId: resultado.jobId },
  });
  assert.equal(evento.attempts, 3, 'nenhum incremento perdido (1 + 2)');
  assert.equal(evento.status, 'PENDING');
});

test('F1: falha tardia não altera um evento já PUBLISHED (update condicional)', async () => {
  const { clip } = await makeFixture(base);
  const resultado = await requestGeneration(clip.id, brokenQueue()); // PENDING
  const evento = await prisma.generationOutbox.findUnique({
    where: { jobId: resultado.jobId },
  });
  assert.equal(evento.attempts, 1);

  // Falha "em voo": o add falha DEPOIS de outra instância ter publicado.
  let falhar;
  const filaLenta = {
    add: () =>
      new Promise((_, reject) => {
        falhar = () => reject(new Error('redis indisponível'));
      }),
  };
  const emCurso = publishOutboxEvent(evento.id, filaLenta);

  // Outra instância publica com sucesso enquanto o add está em voo.
  await prisma.generationOutbox.update({
    where: { id: evento.id },
    data: { status: 'PUBLISHED', publishedAt: new Date() },
  });
  falhar();

  assert.equal(await emCurso, 'ALREADY');
  const intacto = await prisma.generationOutbox.findUnique({
    where: { jobId: resultado.jobId },
  });
  assert.equal(intacto.status, 'PUBLISHED');
  assert.equal(intacto.attempts, 1, 'falha tardia não altera o contador');
});

test('F1: attempts nunca excede o limite sob concorrência; FAILED correto', async () => {
  const { clip } = await makeFixture(base);
  const resultado = await requestGeneration(clip.id, brokenQueue()); // attempts=1
  const evento = await prisma.generationOutbox.findUnique({
    where: { jobId: resultado.jobId },
  });

  // 8 falhas simultâneas com limite 5 → o contador para em 5 e fica FAILED.
  const resultados = await Promise.all(
    Array.from({ length: 8 }, () =>
      publishOutboxEvent(evento.id, brokenQueue()),
    ),
  );
  assert.ok(
    resultados.every((r) => r === 'FAILED' || r === 'ALREADY'),
    `resultados inesperados: ${JSON.stringify(resultados)}`,
  );

  const final = await prisma.generationOutbox.findUnique({
    where: { jobId: resultado.jobId },
  });
  assert.equal(final.attempts, 5, 'contador nunca ultrapassa o limite');
  assert.equal(final.status, 'FAILED');
  assert.match(final.lastError, /redis indisponível/);
});

test('7. regeneração após recuperação: tentativa 2 + evento novo; histórico 1+2 intacto', async () => {
  const { clip } = await makeFixture(base);

  // Crash simulado e recuperação (como nos testes 2 e 3).
  const r1 = await requestGeneration(clip.id, brokenQueue());
  await publishPendingOutbox(50, inspectQueue);

  // O worker (Etapa 3) é quem processaria; simulamos o ciclo de estados real.
  await prisma.clip.updateMany({
    where: { id: clip.id, status: 'QUEUED' },
    data: { status: 'GENERATING' },
  });
  await prisma.clip.updateMany({
    where: { id: clip.id, status: 'GENERATING' },
    data: { status: 'GENERATED' },
  });

  // Regeneração: nova tentativa + novo evento; histórico intacto.
  const res = await post(base, `/clips/${clip.id}/generate`);
  assert.equal(res.status, 202);
  const corpo = await res.json();
  assert.equal(corpo.attempt.attempt, 2);
  assert.equal(corpo.jobId, `${clip.id}|2`);
  assert.equal(corpo.published, true);

  const historico = await prisma.clipAttempt.findMany({
    where: { clipId: clip.id },
    orderBy: { attempt: 'asc' },
  });
  assert.deepEqual(
    historico.map((a) => a.bullmqJobId),
    [`${clip.id}|1`, `${clip.id}|2`],
  );

  const eventos = await prisma.generationOutbox.findMany({
    where: { clipId: clip.id },
    orderBy: { attempt: 'asc' },
  });
  assert.deepEqual(
    eventos.map((e) => [e.attempt, e.status]),
    [[1, 'PUBLISHED'], [2, 'PUBLISHED']],
  );

  // A ordem narrativa do clip nunca mudou.
  const naDb = await prisma.clip.findUnique({ where: { id: clip.id } });
  assert.equal(naDb.narrativePosition, clip.narrativePosition);
  assert.equal(naDb.number, clip.number);
});
