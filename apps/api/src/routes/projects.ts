import { createProject, getProject, listProjects } from '@valer/db';
import { HttpError, Router, requireString, optionalString, result } from '../http.js';

export function registerProjectRoutes(router: Router): void {
  router.add('POST', '/projects', async ({ body }) => {
    const name = requireString(body, 'name');
    const description = optionalString(body, 'description');
    const project = await createProject({ name, description });
    return result(201, project);
  });

  router.add('GET', '/projects', async () => result(200, await listProjects()));

  router.add('GET', '/projects/:id', async ({ params }) => {
    const project = await getProject(params.id);
    if (!project) throw new HttpError(404, `Projeto ${params.id} não existe.`);
    return result(200, project);
  });
}
