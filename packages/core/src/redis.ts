/** Opções de ligação Redis aceites pelo BullMQ/ioredis (subconjunto usado). */
export interface RedisConnectionOptions {
  host: string;
  port: number;
  username?: string;
  password?: string;
  /**
   * BullMQ exige `maxRetriesPerRequest: null` — as operações bloqueantes
   * (BRPOPLPUSH, BZPOPMIN…) não podem abortar por limite de retries.
   */
  maxRetriesPerRequest: null;
}

/**
 * Converte uma URL Redis (ex.: "redis://localhost:6379") em opções de ligação.
 * Função pura — sem dependências de Node ou browser.
 */
export function redisConnectionOptions(rawUrl: string): RedisConnectionOptions {
  const url = new URL(rawUrl);
  const username = url.username ? decodeURIComponent(url.username) : undefined;
  const password = url.password ? decodeURIComponent(url.password) : undefined;

  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
    maxRetriesPerRequest: null,
  };
}
