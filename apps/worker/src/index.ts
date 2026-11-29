import { APP_NAME, QUEUE_NAMES } from '@valer/core';
import { startClipGenerationWorker } from './worker.js';
import { REDIS_URL } from './config.js';

const worker = startClipGenerationWorker();

console.log(
  `${APP_NAME} · worker ativo — fila "${QUEUE_NAMES.clipGeneration}" (Redis: ${REDIS_URL})`,
);

async function shutdown(): Promise<void> {
  await worker.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
