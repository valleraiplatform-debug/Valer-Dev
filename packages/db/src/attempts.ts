import { prisma } from './client.js';
import type { ClipAttempt, ClipAttemptTrigger, ClipStatus } from '@prisma/client';

export interface StartAttemptInput {
  /** Origem da tentativa: pedido do utilizador ou re-enfileiramento automático. */
  trigger: ClipAttemptTrigger;
  /**
   * ID do job BullMQ quando a tentativa vem da fila. Retries internos do
   * BullMQ reutilizam a MESMA tentativa (mesmo jobId) — o `@unique` garante
   * que nunca há registos duplicados.
   */
  bullmqJobId?: string;
}

/**
 * Regista uma nova tentativa de geração — transacional e serializada por clip
 * (advisory lock); `attempt` é o sequencial por clip (1, 2, 3…).
 */
export async function startClipAttempt(
  clipId: string,
  input: StartAttemptInput,
): Promise<ClipAttempt> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`clip-attempt:${clipId}`}))`;

    const clip = await tx.clip.findUnique({
      where: { id: clipId },
      select: { id: true },
    });
    if (!clip) throw new Error(`Clip ${clipId} não existe.`);

    const last = await tx.clipAttempt.findFirst({
      where: { clipId },
      orderBy: { attempt: 'desc' },
      select: { attempt: true },
    });

    return tx.clipAttempt.create({
      data: {
        clipId,
        attempt: (last?.attempt ?? 0) + 1,
        trigger: input.trigger,
        ...(input.bullmqJobId !== undefined
          ? { bullmqJobId: input.bullmqJobId }
          : {}),
      },
    });
  });
}

/**
 * Fecha uma tentativa com o resultado (GENERATED/FAILED).
 * Idempotente: uma tentativa já fechada NUNCA é reescrita — devolve 0.
 */
export async function finishClipAttempt(
  attemptId: string,
  result: { status: Extract<ClipStatus, 'GENERATED' | 'FAILED'>; error?: string },
): Promise<number> {
  const res = await prisma.clipAttempt.updateMany({
    where: { id: attemptId, finishedAt: null },
    data: {
      status: result.status,
      finishedAt: new Date(),
      ...(result.error !== undefined ? { error: result.error } : {}),
    },
  });
  return res.count;
}

/** Encontra a tentativa pelo id do job BullMQ (dedupe de retries). */
export function getClipAttemptByJobId(bullmqJobId: string) {
  return prisma.clipAttempt.findUnique({ where: { bullmqJobId } });
}

/** Histórico completo de tentativas de um clip, com os respetivos snapshots. */
export function listClipAttempts(clipId: string) {
  return prisma.clipAttempt.findMany({
    where: { clipId },
    orderBy: { attempt: 'asc' },
    include: { references: { include: { asset: true } } },
  });
}
