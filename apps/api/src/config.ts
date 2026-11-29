/** Configuração da API — lida do ambiente (ver .env na raiz). */

export const PORT = Number(process.env.PORT ?? 4000);

export const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
