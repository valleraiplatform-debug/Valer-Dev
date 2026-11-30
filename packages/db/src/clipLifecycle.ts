import { prisma } from './client.js';
import type { Clip, ClipAttempt, ClipStatus, GenerationOutbox } from '@prisma/client';

/**
 * Máquina de estados do ciclo de vida da geração.
 * TRANSIÇÕES PERMITIDAS (a partir de → para):
 *   PENDING    → QUEUED                    (enfileirar)
 *   QUEUED     → GENERATING | FAILED       (worker inicia / falha de publicação)
 *   GENERATING → GENERATED | FAILED        (worker termina)
 *   GENERATED  → QUEUED                    (regeneração)
 *   FAILED     → QUEUED                    (regeneração)
 */
const TRANSITIONS: Record<ClipStatus, readonly ClipStatus[]> = {
  PENDING: ['QUEUED'],
  QUEUED: ['GENERATING', 'FAILED'],
  GENERATING: ['GENERATED', 'FAILED'],
  GENERATED: ['QUEUED'],
  FAILED: ['QUEUED'],
};

function sourcesFor(target: ClipStatus): ClipStatus[] {
  return (Object.keys(TRANSITIONS) as ClipStatus[]).filter((from) =>
    TRANSITIONS[from].includes(target),
  );
}

/**
 * Transição condicional de estado — atómica.
 *
 * A atualização filtra pelos estados de origem válidos (`updateMany`), pelo
 * que duas transições concorrentes nunca produzem estados ilegais: exatamente
 * uma é aplicada; a outra falha. Nenhuma transição toca em `number` ou
 * `narrativePosition` — a ordem narrativa é intocável.
 */
export async function transitionClipStatus(
  clipId: string,
  target: ClipStatus,
): Promise<Clip> {
  const res = await prisma.clip.updateMany({
    where: { id: clipId, status: { in: sourcesFor(target) } },
    data: { status: target },
  });

  if (res.count === 0) {
    const clip = await prisma.clip.findUnique({
      where: { id: clipId },
      select: { status: true },
    });
    throw new Error(
      `Transição inválida: clip ${clipId} está em "${clip?.status ?? '?'}" e não pode passar para "${target}".`,
    );
  }

  return prisma.clip.findUniqueOrThrow({ where: { id: clipId } });
}

/** Estados a partir dos quais é permitido enfileirar geração. */
const ENQUEUE_SOURCES: readonly ClipStatus[] = ['PENDING', 'GENERATED', 'FAILED'];

/** Resultado do enfileiramento: clip em QUEUED + tentativa + evento outbox. */
export interface QueuedClip {
  clip: Clip;
  attempt: ClipAttempt;
  /** Evento do Transactional Outbox (PENDING) — criado nesta transação. */
  outbox: GenerationOutbox;
}

/**
 * jobId estável do job de geração de um clip ("clipId|attempt").
 * O BullMQ 6 proíbe ":" em custom job ids; "|" nunca ocorre em cuid()s.
 * Único formato — partilhado por quem persiste (aqui) e por quem publica
 * (apps/api/src/service/generation.ts).
 */
export function clipGenerationJobId(clipId: string, attempt: number): string {
  return `${clipId}|${attempt}`;
}

/**
 * Transita o clip para QUEUED, cria a tentativa USER com jobId estável
 * ("clipId|attempt") E persiste o evento no Transactional Outbox — tudo numa
 * ÚNICA transação PostgreSQL (o bloqueio de linha do clip serializa pedidos
 * concorrentes).
 *
 * A publicação do job em Redis/BullMQ é um passo SEPARADO e posterior —
 * PostgreSQL e Redis NÃO partilham transação. Se o processo morrer após o
 * commit, o evento fica PENDING no outbox e é recuperável (dispatcher /
 * reinício da API) — ver apps/api/src/service/outbox.ts.
 */
export async function queueClipForGeneration(
  clipId: string,
): Promise<QueuedClip> {
  return prisma.$transaction(async (tx) => {
    // Transição condicional — atómica; o "perdedor" de uma corrida recebe erro.
    const res = await tx.clip.updateMany({
      where: { id: clipId, status: { in: [...ENQUEUE_SOURCES] } },
      data: { status: 'QUEUED' },
    });
    if (res.count === 0) {
      const clip = await tx.clip.findUnique({
        where: { id: clipId },
        select: { status: true },
      });
      throw new Error(
        `Transição inválida: clip ${clipId} está em "${clip?.status ?? '?'}" — geração duplicada ou estado não autorizado.`,
      );
    }

    const last = await tx.clipAttempt.findFirst({
      where: { clipId },
      orderBy: { attempt: 'desc' },
      select: { attempt: true },
    });
    const next = (last?.attempt ?? 0) + 1;
    const jobId = clipGenerationJobId(clipId, next);
    const attempt = await tx.clipAttempt.create({
      data: {
        clipId,
        attempt: next,
        trigger: 'USER',
        bullmqJobId: jobId,
      },
    });

    const clip = await tx.clip.findUniqueOrThrow({
      where: { id: clipId },
      include: { scene: { select: { index: true } } },
    });

    // Evento do outbox — MESMA transação: commit sem publicação fica PENDING
    // e é recuperável; nunca há perda de eventos confirmados em PostgreSQL.
    const outbox = await tx.generationOutbox.create({
      data: {
        jobId,
        clipId,
        attempt: next,
        payload: {
          clipId,
          sceneIndex: clip.scene.index,
          narrativePosition: clip.narrativePosition,
          attempt: next,
        },
      },
    });

    return { clip, attempt, outbox };
  });
}
