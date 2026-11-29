import { Worker } from 'bullmq';
import { QUEUE_NAMES, type ClipGenerationJobData } from '@valer/core';
import { redisConnection } from './queues/connection.js';
import { processClipGeneration } from './processors/clipGeneration.js';
import { WORKER_CONCURRENCY } from './config.js';

/** Cria e arranca o worker da fila de geração de clips. */
export function startClipGenerationWorker(): Worker<ClipGenerationJobData, void> {
  const worker = new Worker<ClipGenerationJobData, void>(
    QUEUE_NAMES.clipGeneration,
    processClipGeneration,
    {
      connection: redisConnection,
      concurrency: WORKER_CONCURRENCY,
    },
  );

  worker.on('failed', (job, err) => {
    console.error(`[clip-generation] job ${job?.id ?? '?'} falhou: ${err.message}`);
  });
  worker.on('error', (err) => {
    console.error(`[clip-generation] erro no worker: ${err.message}`);
  });

  return worker;
}
