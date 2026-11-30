import {
  attachCharacterToClip,
  createClip,
  detachCharacterFromClip,
  getClip,
  listClipCharacters,
  listClipsByScene,
  resolveClipReferenceSet,
} from '@valer/db';
import {
  HttpError,
  Router,
  noContent,
  requireString,
  result,
} from '../http.js';
import { requestGeneration } from '../service/generation.js';

export function registerClipRoutes(router: Router): void {
  router.add('POST', '/scenes/:id/clips', async ({ params, body }) => {
    const prompt = requireString(body, 'prompt');
    const clip = await createClip(params.id, { prompt });
    return result(201, clip);
  });

  // Ordem narrativa (scene.index, narrativePosition) — nunca por datas/estado.
  router.add('GET', '/scenes/:id/clips', async ({ params }) =>
    result(200, await listClipsByScene(params.id)),
  );

  router.add('GET', '/clips/:id', async ({ params }) => {
    const clip = await getClip(params.id);
    if (!clip) throw new HttpError(404, `Clip ${params.id} não existe.`);
    return result(200, clip);
  });

  // Anexação EXPLÍCITA de personagem ao clip (valida Project/Story) — idempotente.
  router.add(
    'POST',
    '/clips/:id/characters/:characterId',
    async ({ params }) => {
      const appearance = await attachCharacterToClip(
        params.id,
        params.characterId,
      );
      return result(200, appearance);
    },
  );

  // Remove apenas a APARIÇÃO — nunca apaga personagem nem histórico.
  router.add(
    'DELETE',
    '/clips/:id/characters/:characterId',
    async ({ params }) => {
      const removed = await detachCharacterFromClip(
        params.id,
        params.characterId,
      );
      if (removed === 0) {
        throw new HttpError(
          404,
          `Personagem ${params.characterId} não está anexado ao clip ${params.id}.`,
        );
      }
      return noContent();
    },
  );

  router.add('GET', '/clips/:id/characters', async ({ params }) =>
    result(200, await listClipCharacters(params.id)),
  );

  // Conjunto de referências visuais do clip (imagens-base dos anexados,
  // frame aprovado do predecessor imediato, derivada mais recente).
  router.add('GET', '/clips/:id/references', async ({ params }) =>
    result(200, await resolveClipReferenceSet(params.id)),
  );

  // Disparo real de geração: QUEUED + tentativa USER + job BullMQ.
  router.add('POST', '/clips/:id/generate', async ({ params }) =>
    result(202, await requestGeneration(params.id)),
  );
}
