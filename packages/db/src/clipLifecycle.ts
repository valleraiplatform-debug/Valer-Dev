import { prisma } from './client.js';
import type { Clip, ClipStatus } from '@prisma/client';

/**
 * Máquina de estados do ciclo de vida da geração.
 * TRANSIÇÕES PERMITIDAS (a partir de → para):
 *   PENDING    → QUEUED                    (enfileirar)
 *   QUEUED     → GENERATING                (worker inicia)
 *   GENERATING → GENERATED | FAILED        (worker termina)
 *   GENERATED  → QUEUED                    (regeneração)
 *   FAILED     → QUEUED                    (regeneração)
 */
const TRANSITIONS: Record<ClipStatus, readonly ClipStatus[]> = {
  PENDING: ['QUEUED'],
  QUEUED: ['GENERATING'],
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
