import { createServer } from 'node:http';
import { APP_NAME } from '@valer/core';
import { prisma } from '@valer/db';
import { PORT } from './config.js';

/** Verifica a ligação à base de dados (não deve derrubar a API). */
async function dbStatus(): Promise<'up' | 'down'> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return 'up';
  } catch {
    return 'down';
  }
}

export function startApiServer(port = PORT) {
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url?.startsWith('/health')) {
      const db = await dbStatus();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'api', db }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  server.listen(port, () => {
    console.log(`${APP_NAME} · api a escutar em http://localhost:${port}`);
  });

  return server;
}
