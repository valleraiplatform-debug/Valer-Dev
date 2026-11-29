export * from './generation.js';
export * from './storage.js';

import {
  NoopGenerationProvider,
  type ClipGenerationProvider,
} from './generation.js';
import { NoopStorageProvider, type StorageProvider } from './storage.js';

/**
 * Seleção de providers — Fase 1 escolherá por env (ex.: provider real de
 * geração e MinIO para storage). Na Fase 0 devolve os placeholders.
 */
export function getGenerationProvider(): ClipGenerationProvider {
  return new NoopGenerationProvider();
}

export function getStorageProvider(): StorageProvider {
  return new NoopStorageProvider();
}
