import { prisma } from '@valer/db';
import { startApiServer } from './server.js';
import { closeClipGenerationQueue } from './queue/clipGeneration.js';
import { closeRedis } from './redis.js';
import { startOutboxDispatcher } from './service/outbox.js';

const server = startApiServer();

// Transactional Outbox — recuperação imediata de eventos PENDING de execuções
// anteriores + ciclo periódico de publicação (reinício da API = recuperação).
const stopOutboxDispatcher = startOutboxDispatcher();

async function shutdown(): Promise<void> {
  server.close();
  server.closeAllConnections();
  await stopOutboxDispatcher();
  await closeClipGenerationQueue();
  await closeRedis();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
