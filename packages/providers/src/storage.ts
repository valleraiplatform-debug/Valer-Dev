/**
 * Contrato do provider de armazenamento (MinIO/S3).
 * A implementação real com SDK S3 chega na Fase 1.
 */

export interface PutObjectResult {
  key: string;
}

export interface StorageProvider {
  readonly name: string;
  /** `Uint8Array` em vez de `Buffer`: Buffer É um Uint8Array, e o contrato mantém-se isomórfico. */
  put(key: string, body: Uint8Array | string, contentType?: string): Promise<PutObjectResult>;
  /** URL pública/assinada para leitura do objeto. */
  objectUrl(key: string): string;
}

/** Implementação placeholder — não persiste nada. */
export class NoopStorageProvider implements StorageProvider {
  readonly name = 'noop';

  async put(key: string): Promise<PutObjectResult> {
    return { key };
  }

  objectUrl(key: string): string {
    return `noop://${key}`;
  }
}
