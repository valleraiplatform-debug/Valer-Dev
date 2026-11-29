import { Queue } from 'bullmq';
import {
  QUEUE_NAMES,
  redisConnectionOptions,
  type ClipGenerationJobData,
} from '@valer/core';
import { REDIS_URL } from '../config.js';

let queue: Queue<ClipGenerationJobData> | undefined;

/**
 * Fila de geração de clips — lado produtor (API).
 * A lógica de enfileirar clips chega na Fase 1; aqui fica apenas a estrutura.
 */
export function getClipGenerationQueue(): Queue<ClipGenerationJobData> {
  queue ??= new Queue(QUEUE_NAMES.clipGeneration, {
    connection: redisConnectionOptions(REDIS_URL),
  });
  return queue;
}
