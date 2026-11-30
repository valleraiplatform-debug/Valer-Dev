import { prisma } from '@valer/db';
import type { Redis } from 'ioredis';
import { Router, result } from '../http.js';
import { getRedisClient } from '../redis.js';

async function dbStatus(): Promise<'up' | 'down'> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return 'up';
  } catch {
    return 'down';
  }
}

/** Aguarda (limitado) que a ligação Redis esteja pronta para comandos. */
function waitReady(client: Redis, timeoutMs = 3000): Promise<void> {
  if (client.status === 'ready') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('redis não ficou pronto a tempo'));
    }, timeoutMs);
    const onReady = () => {
      cleanup();
      resolve();
    };
    function cleanup() {
      clearTimeout(timer);
      client.off('ready', onReady);
    }
    client.once('ready', onReady);
  });
}

async function redisStatus(): Promise<'up' | 'down'> {
  try {
    const client = getRedisClient();
    await waitReady(client);
    const pong = await client.ping();
    return pong === 'PONG' ? 'up' : 'down';
  } catch {
    return 'down';
  }
}

/**
 * GET /health — estado real de cada dependência.
 * 200 quando PostgreSQL e Redis estão acessíveis; 503 caso contrário.
 */
export function registerHealthRoutes(router: Router): void {
  router.add('GET', '/health', async () => {
    const [db, redis] = await Promise.all([dbStatus(), redisStatus()]);
    const ok = db === 'up' && redis === 'up';
    return result(ok ? 200 : 503, { ok, service: 'api', db, redis });
  });
}
