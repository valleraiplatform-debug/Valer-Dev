import { Redis } from 'ioredis';
import { redisConnectionOptions } from '@valer/core';
import { REDIS_URL } from './config.js';

/**
 * Cliente Redis dedicado da API — usado no /health (PING).
 * `enableOfflineQueue: false` faz os comandos falharem imediatamente quando o
 * Redis está indisponível (o health não pode ficar suspenso à espera).
 * O BullMQ cria a sua própria ligação a partir das mesmas opções.
 */
let client: Redis | undefined;

export function getRedisClient(): Redis {
  client ??= new Redis({
    ...redisConnectionOptions(REDIS_URL),
    enableOfflineQueue: false,
  });
  return client;
}

export async function closeRedis(): Promise<void> {
  if (!client) return;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
  client = undefined;
}
