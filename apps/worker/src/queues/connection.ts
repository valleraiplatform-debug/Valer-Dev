import { redisConnectionOptions } from '@valer/core';
import { REDIS_URL } from '../config.js';

/** Ligação Redis partilhada pelas filas/worker deste processo. */
export const redisConnection = redisConnectionOptions(REDIS_URL);
