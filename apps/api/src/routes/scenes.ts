import { createScene, listScenes } from '@valer/db';
import { Router, requireString, result } from '../http.js';

export function registerSceneRoutes(router: Router): void {
  router.add('POST', '/stories/:id/scenes', async ({ params, body }) => {
    const title = requireString(body, 'title');
    const scene = await createScene(params.id, { title });
    return result(201, scene);
  });

  router.add('GET', '/stories/:id/scenes', async ({ params }) =>
    result(200, await listScenes(params.id)),
  );
}
