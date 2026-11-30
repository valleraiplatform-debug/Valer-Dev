import {
  createCharacter,
  getCharacter,
  getProject,
  registerCharacterBaseImage,
} from '@valer/db';
import {
  HttpError,
  Router,
  optionalNumber,
  optionalString,
  requireString,
  result,
} from '../http.js';

export function registerCharacterRoutes(router: Router): void {
  router.add('POST', '/projects/:id/characters', async ({ params, body }) => {
    const project = await getProject(params.id);
    if (!project) throw new HttpError(404, `Projeto ${params.id} não existe.`);
    const name = requireString(body, 'name');
    const description = optionalString(body, 'description');
    const character = await createCharacter(params.id, { name, description });
    return result(201, character);
  });

  router.add('GET', '/characters/:id', async ({ params }) => {
    const character = await getCharacter(params.id);
    if (!character) {
      throw new HttpError(404, `Personagem ${params.id} não existe.`);
    }
    return result(200, character);
  });

  // Registo da imagem-base oficial: assetKey + metadados apenas — o upload
  // físico ao storage é feito noutra etapa; aqui não se inventa ficheiro.
  router.add('POST', '/characters/:id/base-image', async ({ params, body }) => {
    const assetKey = requireString(body, 'assetKey');
    const contentType = optionalString(body, 'contentType');
    const sizeBytes = optionalNumber(body, 'sizeBytes');
    const metadata = (body as { metadata?: unknown } | null)?.metadata;
    const asset = await registerCharacterBaseImage(params.id, {
      assetKey,
      contentType,
      sizeBytes,
      metadata,
    });
    return result(201, asset);
  });
}
