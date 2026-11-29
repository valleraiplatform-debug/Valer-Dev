/**
 * Estrutura para Redis + BullMQ (a lógica completa das filas chega na Fase 1).
 * Nomes de filas e payloads partilhados entre produtor (apps/api) e
 * consumidor (apps/worker).
 */

/** Nomes canónicos das filas BullMQ. */
export const QUEUE_NAMES = {
  /** Geração de clips (consumida pelo apps/worker). */
  clipGeneration: 'clip-generation',
} as const;

/** Payload do job de geração de um clip. */
export interface ClipGenerationJobData {
  /** ID único do clip (Clip.id). */
  clipId: string;
  /** Índice sequencial da cena (apenas contexto/observabilidade). */
  sceneIndex: number;
  /** Posição narrativa do clip (NÃO é afetada pela conclusão da geração). */
  narrativePosition: number;
  /** Número da tentativa de geração (1, 2, 3…). */
  attempt: number;
}
