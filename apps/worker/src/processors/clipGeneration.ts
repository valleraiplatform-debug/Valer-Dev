import type { Job } from 'bullmq';
import type { ClipGenerationJobData } from '@valer/core';

/**
 * Processador da fila de geração de clips — STUB da Fase 0.
 *
 * Na Fase 1, este processador irá:
 *  1. registar ClipAttempt (histórico de tentativas);
 *  2. invocar o provider de geração (packages/providers);
 *  3. guardar o asset no MinIO (packages/providers · storage);
 *  4. atualizar Clip.status (PENDING → GENERATING → GENERATED/FAILED).
 *
 * REGRA DE OURO: a conclusão da geração NUNCA altera a posição narrativa
 * (Clip.narrativePosition) nem a ordem de apresentação dos clips.
 */
export async function processClipGeneration(
  job: Job<ClipGenerationJobData>,
): Promise<void> {
  console.log(
    `[clip-generation] job ${job.id ?? '(sem id)'} recebido (stub da Fase 0)`,
    job.data,
  );
}
