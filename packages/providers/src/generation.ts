/**
 * Contrato do provider de geração de clips.
 * Implementações reais (ex.: modelo de vídeo) chegam na Fase 1.
 */

export interface ClipGenerationInput {
  /** Índice sequencial da cena. */
  sceneIndex: number;
  /** Posição narrativa do clip (não afetada pelo momento da geração). */
  narrativePosition: number;
  /** Prompt/descrição para geração. */
  prompt: string;
  /** Número da tentativa (1, 2, 3…). */
  attempt: number;
}

export interface ClipGenerationOutput {
  /** Chave do asset gerado (para armazenar no MinIO/S3). */
  assetKey: string;
}

export interface ClipGenerationProvider {
  readonly name: string;
  generate(input: ClipGenerationInput): Promise<ClipGenerationOutput>;
}

/** Implementação placeholder — devolve uma chave determinística, sem gerar nada. */
export class NoopGenerationProvider implements ClipGenerationProvider {
  readonly name = 'noop';

  async generate(input: ClipGenerationInput): Promise<ClipGenerationOutput> {
    return {
      assetKey: `noop/scene-${input.sceneIndex}/clip-${input.narrativePosition}/attempt-${input.attempt}`,
    };
  }
}
