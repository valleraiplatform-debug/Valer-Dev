import type { Queue } from 'bullmq';
import type { ClipGenerationJobData } from '@valer/core';
import { getClip, queueClipForGeneration } from '@valer/db';
import { HttpError } from '../http.js';
import { getClipGenerationQueue } from '../queue/clipGeneration.js';
import { publishOutboxEvent } from './outbox.js';

/** Resultado de um pedido de geração aceite. */
export interface GenerationRequestResult {
  clipId: string;
  status: 'QUEUED';
  attempt: {
    id: string;
    attempt: number;
    trigger: 'USER';
    bullmqJobId: string;
  };
  /** ID estável do job BullMQ ("clipId|attempt"). */
  jobId: string;
  /**
   * true — job já aceite pela fila BullMQ.
   * false — evento PENDING no Transactional Outbox; o dispatcher repete a
   * publicação (nunca é apresentado como publicado com sucesso).
   */
  published: boolean;
}

/**
 * Serviço real de enfileiramento de geração com Transactional Outbox.
 *
 * SEQUÊNCIA (sem atomicidade distribuída — PostgreSQL ≠ Redis):
 *   1. transição condicional → QUEUED + tentativa USER + evento outbox,
 *      numa ÚNICA transação PostgreSQL (queueClipForGeneration);
 *   2. publicação do job em Redis/BullMQ com jobId estável — repetível.
 *
 * GARANTIAS (ver também apps/api/src/service/outbox.ts):
 *   - commit sem publicação → evento PENDING, recuperável pelo dispatcher
 *     ou pelo reinício da API; nenhuma tentativa ou referência histórica é
 *     apagada ou duplicada;
 *   - publicação repetida não cria jobs duplicados (dedupe por jobId);
 *   - um evento PENDING/FAILED NUNCA é apresentado como publicado ou gerado.
 */
export async function requestGeneration(
  clipId: string,
  queue: Queue<ClipGenerationJobData> = getClipGenerationQueue(),
): Promise<GenerationRequestResult> {
  const existing = await getClip(clipId);
  if (!existing) throw new HttpError(404, `Clip ${clipId} não existe.`);

  if (existing.status === 'QUEUED' || existing.status === 'GENERATING') {
    throw new HttpError(
      409,
      `Clip ${clipId} já está em "${existing.status}" — geração duplicada recusada.`,
    );
  }

  // 1) Transição → QUEUED + tentativa USER + evento outbox (atômico em PG).
  let queued;
  try {
    queued = await queueClipForGeneration(clipId);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/Transição inválida/i.test(message)) {
      // Corrida perdida: outro pedido passou o clip para QUEUED entretanto.
      throw new HttpError(409, message);
    }
    throw e;
  }

  const jobId = queued.outbox.jobId;

  // 2) Publicação — passo separado; falha não perde o evento (outbox).
  const published = (await publishOutboxEvent(queued.outbox.id, queue)) === 'PUBLISHED';
  if (!published) {
    console.warn(
      `[generation] evento ${jobId} pendente no outbox — o dispatcher repetirá a publicação`,
    );
  }

  return {
    clipId,
    status: 'QUEUED',
    attempt: {
      id: queued.attempt.id,
      attempt: queued.attempt.attempt,
      trigger: 'USER',
      bullmqJobId: jobId,
    },
    jobId,
    published,
  };
}
