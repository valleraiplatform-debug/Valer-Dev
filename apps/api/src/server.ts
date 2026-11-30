import { createServer, type Server } from 'node:http';
import { APP_NAME } from '@valer/core';
import { PORT } from './config.js';
import { Router } from './http.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerStoryRoutes } from './routes/stories.js';
import { registerCharacterRoutes } from './routes/characters.js';
import { registerSceneRoutes } from './routes/scenes.js';
import { registerClipRoutes } from './routes/clips.js';

/** Regista todas as rotas da API no router interno. */
function buildRouter(): Router {
  const router = new Router();
  registerHealthRoutes(router);
  registerProjectRoutes(router);
  registerStoryRoutes(router);
  registerCharacterRoutes(router);
  registerSceneRoutes(router);
  registerClipRoutes(router);
  return router;
}

/** Arranca o servidor HTTP da API (port 0 = porta efémera, usado nos testes). */
export function startApiServer(port = PORT): Server {
  const router = buildRouter();

  const server = createServer((req, res) => {
    void router.handle(req, res);
  });

  server.listen(port, () => {
    const address = server.address();
    const bound = typeof address === 'object' && address ? address.port : port;
    console.log(`${APP_NAME} · api a escutar em http://localhost:${bound}`);
  });

  return server;
}
