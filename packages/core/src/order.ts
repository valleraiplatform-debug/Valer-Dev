/**
 * REGRA DE OURO — Ordem narrativa dos clips.
 *
 * A ordem narrativa é determinada EXCLUSIVAMENTE por:
 *   1. índice da história dentro do projeto (storyIndex), quando presente;
 *   2. índice sequencial da cena dentro da história (sceneIndex);
 *   3. posição narrativa do clip dentro da cena (narrativePosition).
 *
 * A ordem em que a geração termina NUNCA afeta a ordem narrativa:
 * um clip gerado mais tarde nunca aparece antes de um clip anterior.
 * Campos como createdAt, updatedAt ou estado de geração são proibidos
 * como critério de ordenação narrativa.
 */

/** Dados mínimos necessários para ordenar um clip pela ordem narrativa. */
export interface ClipOrderInfo {
  /**
   * Índice da história dentro do projeto (1, 2, 3…).
   * Opcional: sem histórias, a ordem reduz-se a (sceneIndex, narrativePosition).
   */
  storyIndex?: number;
  /** Índice sequencial da cena (1, 2, 3…). */
  sceneIndex: number;
  /** Posição narrativa do clip dentro da cena. */
  narrativePosition: number;
}

/**
 * Compara dois clips pela ordem narrativa:
 * (storyIndex, sceneIndex, narrativePosition).
 * Devolve < 0 se `a` vem antes, > 0 se vem depois, 0 se equivalentes.
 */
export function compareNarrativeOrder(a: ClipOrderInfo, b: ClipOrderInfo): number {
  return (
    (a.storyIndex ?? 0) - (b.storyIndex ?? 0) ||
    a.sceneIndex - b.sceneIndex ||
    a.narrativePosition - b.narrativePosition
  );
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
