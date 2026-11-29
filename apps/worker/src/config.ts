/** Configuração do worker — lida do ambiente (ver .env na raiz). */

export const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

export const WORKER_CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 2);
