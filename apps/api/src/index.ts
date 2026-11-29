import { prisma } from '@valer/db';
import { startApiServer } from './server.js';

const server = startApiServer();

async function shutdown(): Promise<void> {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
