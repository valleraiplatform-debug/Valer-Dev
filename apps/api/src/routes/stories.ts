import {
  addCharacterToStory,
  createStory,
  getProject,
  getStory,
  listStoryCharacters,
  removeCharacterFromStory,
} from '@valer/db';
import {
  HttpError,
  Router,
  noContent,
  optionalString,
  requireString,
  result,
} from '../http.js';

export function registerStoryRoutes(router: Router): void {
  router.add('POST', '/projects/:id/stories', async ({ params, body }) => {
    const project = await getProject(params.id);
    if (!project) throw new HttpError(404, `Projeto ${params.id} não existe.`);
    const title = requireString(body, 'title');
    const synopsis = optionalString(body, 'synopsis');
    const story = await createStory(params.id, { title, synopsis });
    return result(201, story);
  });

  router.add('GET', '/stories/:id', async ({ params }) => {
    const story = await getStory(params.id);
    if (!story) throw new HttpError(404, `História ${params.id} não existe.`);
    return result(200, story);
  });

  // Associação (utilização) de personagem à história — idempotente.
  router.add('POST', '/stories/:id/characters', async ({ params, body }) => {
    const characterId = requireString(body, 'characterId');
    const uso = await addCharacterToStory(params.id, characterId);
    return result(200, uso);
  });

  router.add('GET', '/stories/:id/characters', async ({ params }) =>
    result(200, await listStoryCharacters(params.id)),
  );

  // Remove apenas a ASSOCIAÇÃO — nunca apaga personagem nem histórico.
  router.add(
    'DELETE',
    '/stories/:id/characters/:characterId',
    async ({ params }) => {
      const removed = await removeCharacterFromStory(
        params.id,
        params.characterId,
      );
      if (removed === 0) {
        throw new HttpError(
          404,
          `Personagem ${params.characterId} não está associado à história ${params.id}.`,
        );
      }
      return noContent();
    },
  );
}
