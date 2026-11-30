/** Configuração da API — lida do ambiente (ver .env na raiz). */

export const PORT = Number(process.env.PORT ?? 4000);

export const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

/** Transactional Outbox — tentativas de publicação antes de marcar FAILED. */
export const OUTBOX_MAX_PUBLISH_ATTEMPTS = Number(
  process.env.OUTBOX_MAX_PUBLISH_ATTEMPTS ?? 5,
);

/** Transactional Outbox — intervalo do dispatcher (recuperação de PENDING). */
export const OUTBOX_POLL_INTERVAL_MS = Number(
  process.env.OUTBOX_POLL_INTERVAL_MS ?? 5000,
);
