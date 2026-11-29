/**
 * REGRA DE OURO — Ordem narrativa dos clips.
 *
 * A ordem narrativa é determinada EXCLUSIVAMENTE por:
 *   1. índice sequencial da cena (sceneIndex);
 *   2. posição narrativa do clip dentro da cena (narrativePosition).
 *
 * A ordem em que a geração termina NUNCA afeta a ordem narrativa:
 * um clip gerado mais tarde nunca aparece antes de um clip anterior.
 * Campos como createdAt, updatedAt ou estado de geração são proibidos
 * como critério de ordenação narrativa.
 */

/** Dados mínimos necessários para ordenar um clip pela ordem narrativa. */
export interface ClipOrderInfo {
  /** Índice sequencial da cena (1, 2, 3…). */
  sceneIndex: number;
  /** Posição narrativa do clip dentro da cena. */
  narrativePosition: number;
}

/**
 * Compara dois clips pela ordem narrativa: (sceneIndex, narrativePosition).
 * Devolve < 0 se `a` vem antes, > 0 se vem depois, 0 se equivalentes.
 */
export function compareNarrativeOrder(a: ClipOrderInfo, b: ClipOrderInfo): number {
  return a.sceneIndex - b.sceneIndex || a.narrativePosition - b.narrativePosition;
}

/**
 * Devolve uma NOVA lista ordenada pela ordem narrativa.
 * O input pode chegar por qualquer ordem (ex.: ordem de conclusão da geração).
 */
export function sortClipsByNarrativeOrder<T extends ClipOrderInfo>(
  clips: readonly T[],
): T[] {
  return [...clips].sort(compareNarrativeOrder);
}
