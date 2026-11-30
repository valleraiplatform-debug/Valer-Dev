import type { Queue } from 'bullmq';
import { QUEUE_NAMES, type ClipGenerationJobData } from '@valer/core';
import { prisma, type GenerationOutbox } from '@valer/db';
import { OUTBOX_MAX_PUBLISH_ATTEMPTS, OUTBOX_POLL_INTERVAL_MS } from '../config.js';
import { getClipGenerationQueue } from '../queue/clipGeneration.js';

/**
 * Transactional Outbox — publicação durável dos eventos de geração.
 *
 * O evento é persistido na MESMA transação PostgreSQL que prepara a geração
 * (queueClipForGeneration). A publicação em Redis/BullMQ é um passo POSTERIOR
 * e SEPARADO — não existe transação distribuída PostgreSQL↔Redis. Garantias:
 *
 *  - um commit sem publicação fica PENDING e é recuperável (fast-path,
 *    dispatcher periódico ou reinício da API) — não há perda de eventos
 *    confirmados em PostgreSQL;
 *  - repetir a publicação NUNCA cria jobs duplicados: a BullMQ ignora
 *    `add` com jobId já existente e a marcação de PUBLISHED é um update
 *    condicional (só de PENDING);
 *  - falhas de publicação incrementam `attempts`/`lastError` sem apagar nada;
 *    após OUTBOX_MAX_PUBLISH_ATTEMPTS o evento passa a FAILED (terminal,
 *    re-arrancável por requeueFailedOutbox — operação);
 *  - tentativas históricas (ClipAttempt) e referências nunca são apagadas
 *    nem duplicadas por este serviço.
 */

export type PublishOutcome = 'PUBLISHED' | 'FAILED' | 'ALREADY';

/** Valida e converte o payload persistido em ClipGenerationJobData. */
function toJobData(event: GenerationOutbox): ClipGenerationJobData {
  const p = event.payload as Partial<ClipGenerationJobData> | null;
  if (
    !p ||
    typeof p.clipId !== 'string' ||
    typeof p.sceneIndex !== 'number' ||
    typeof p.narrativePosition !== 'number' ||
    typeof p.attempt !== 'number'
  ) {
    throw new Error(`payload do outbox inválido para o evento ${event.jobId}`);
  }
  return {
    clipId: p.clipId,
    sceneIndex: p.sceneIndex,
    narrativePosition: p.narrativePosition,
    attempt: p.attempt,
  };
}

/**
 * Publica um evento PENDING — idempotente e repetível.
 * - 'PUBLISHED': a BullMQ aceitou o job (ou já existia — dedupe por jobId);
 * - 'FAILED': a publicação falhou desta vez (evento continua na fila do
 *   dispatcher, até esgotar OUTBOX_MAX_PUBLISH_ATTEMPTS);
 * - 'ALREADY': o evento já não estava PENDING (nada a fazer).
 */
export async function publishOutboxEvent(
  eventId: string,
  queue: Queue<ClipGenerationJobData> = getClipGenerationQueue(),
): Promise<PublishOutcome> {
  const event = await prisma.generationOutbox.findUnique({
    where: { id: eventId },
  });
  if (!event) throw new Error(`Evento de outbox ${eventId} não existe.`);
  if (event.status !== 'PENDING') return 'ALREADY';

  try {
    await queue.add(QUEUE_NAMES.clipGeneration, toJobData(event), {
      jobId: event.jobId,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    // jobId já existente na fila = evento já publicado (dedupe) — não é falha.
    if (/already exists/i.test(reason)) {
      await markPublished(event.id);
      return 'PUBLISHED';
    }

    // F1 — incremento ATÓMICO e condicional (sem read-modify-write):
    //  - só conta a falha se o evento ainda estiver PENDING — uma falha
    //    tardia sobre um evento já PUBLISHED não altera nada;
    //  - só incrementa abaixo do limite — dispatchers concorrentes nunca
    //    ultrapassam OUTBOX_MAX_PUBLISH_ATTEMPTS (a condição é reavaliada
    //    sob o bloqueio de linha, na execução do UPDATE);
    //  - `increment` é um único UPDATE ... SET attempts = attempts + 1 —
    //    duas instâncias concorrentes nunca perdem incrementos.
    //  Nota: se a falha não for contada (evento publicado/no limite),
    //  `lastError` mantém o último erro efetivamente contado.
    const atualizado = await prisma.generationOutbox.updateMany({
      where: {
        id: event.id,
        status: 'PENDING',
        attempts: { lt: OUTBOX_MAX_PUBLISH_ATTEMPTS },
      },
      data: { attempts: { increment: 1 }, lastError: reason },
    });

    if (atualizado.count === 0) {
      // Ou o evento foi publicado entretanto (falha tardia sem efeito),
      // ou já se encontra no limite de tentativas.
      const atual = await prisma.generationOutbox.findUniqueOrThrow({
        where: { id: event.id },
        select: { status: true, attempts: true },
      });
      if (
        atual.status === 'PENDING' &&
        atual.attempts >= OUTBOX_MAX_PUBLISH_ATTEMPTS
      ) {
        await transitionToFailed(event, reason);
        return 'FAILED';
      }
      return 'ALREADY';
    }

    // Incrementou: se acabou de atingir o limite, transita para FAILED
    // (transição condicional — só vence a primeira instância que aplicar).
    const atual = await prisma.generationOutbox.findUniqueOrThrow({
      where: { id: event.id },
      select: { attempts: true },
    });
    if (atual.attempts >= OUTBOX_MAX_PUBLISH_ATTEMPTS) {
      await transitionToFailed(event, reason);
    }
    return 'FAILED';
  }

  await markPublished(event.id);
  return 'PUBLISHED';
}

async function markPublished(eventId: string): Promise<void> {
  await prisma.generationOutbox.updateMany({
    where: { id: eventId, status: 'PENDING' },
    data: { status: 'PUBLISHED', publishedAt: new Date() },
  });
}

/** Transição condicional PENDING → FAILED — só vence a primeira instância. */
async function transitionToFailed(
  event: GenerationOutbox,
  reason: string,
): Promise<void> {
  const res = await prisma.generationOutbox.updateMany({
    where: { id: event.id, status: 'PENDING' },
    data: { status: 'FAILED' },
  });
  if (res.count > 0) {
    console.error(
      `[outbox] evento ${event.jobId} marcado FAILED após esgotar as tentativas de publicação: ${reason}`,
    );
  }
}

export interface OutboxPublishSummary {
  processed: number;
  published: number;
  failed: number;
}

/**
 * Publica (por ordem de criação — preserva a ordem de enfileiramento) todos
 * os eventos PENDING. Repetível sem efeitos adversos.
 */
export async function publishPendingOutbox(
  limit = 50,
  queue: Queue<ClipGenerationJobData> = getClipGenerationQueue(),
): Promise<OutboxPublishSummary> {
  const events = await prisma.generationOutbox.findMany({
    where: { status: 'PENDING' },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });

  let published = 0;
  let failed = 0;
  for (const event of events) {
    const outcome = await publishOutboxEvent(event.id, queue);
    if (outcome === 'PUBLISHED') published++;
    else if (outcome === 'FAILED') failed++;
  }
  return { processed: events.length, published, failed };
}

/** Operação: volta a colocar eventos FAILED na fila de publicação. */
export async function requeueFailedOutbox(): Promise<number> {
  const res = await prisma.generationOutbox.updateMany({
    where: { status: 'FAILED' },
    data: { status: 'PENDING', attempts: 0 },
  });
  return res.count;
}

/**
 * Dispatcher do outbox — corre no arranque da API (recuperação imediata de
 * eventos pendentes de execuções anteriores) e depois num ciclo periódico.
 * Devolve a função de paragem (shutdown gracioso). Protegido contra ciclos
 * sobrepostos; o timer é unref'd para não segurar o processo.
 */
export function startOutboxDispatcher(
  intervalMs = OUTBOX_POLL_INTERVAL_MS,
  queue: Queue<ClipGenerationJobData> = getClipGenerationQueue(),
): () => Promise<void> {
  let running = false;
  let stopped = false;

  async function tick(): Promise<void> {
    if (running || stopped) return;
    running = true;
    try {
      await publishPendingOutbox(50, queue);
    } catch (err) {
      console.error(
        '[outbox] ciclo de publicação falhou (será repetido):',
        err instanceof Error ? err.message : err,
      );
    } finally {
      running = false;
    }
  }

  void tick(); // recuperação imediata no arranque (reinício da API)
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();

  return async () => {
    stopped = true;
    clearInterval(timer);
  };
}
