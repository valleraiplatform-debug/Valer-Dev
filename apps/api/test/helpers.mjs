import { startApiServer } from '../dist/server.js';
import { closeClipGenerationQueue } from '../dist/queue/clipGeneration.js';
import { closeRedis } from '../dist/redis.js';
import { prisma } from '@valer/db';

/** Arranca a API real numa porta efémera. */
export function startServer() {
  const server = startApiServer(0);
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

/** Limpa todas as tabelas de domínio (estado isolado por ficheiro de teste). */
export async function resetDatabase() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "GenerationOutbox", "ClipAttemptReference", "ClipAttempt", "ClipCharacter", ' +
      '"StoryCharacter", "Asset", "Clip", "Scene", "Character", "Story", "Project" CASCADE',
  );
}

export async function closeServer(server) {
  await new Promise((resolve) => server.close(resolve));
  server.closeAllConnections();
  await closeClipGenerationQueue();
  await closeRedis();
  await prisma.$disconnect();
}

/** Ajuda para POST com JSON. */
export function post(base, path, body) {
  return fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
}

export function get(base, path) {
  return fetch(base + path);
}

export function del(base, path) {
  return fetch(base + path, { method: 'DELETE' });
}

/** Fixture completa: Project → Story → Scene, com personagem anexado ao clip. */
export async function makeFixture(base) {
  const project = await (await post(base, '/projects', { name: 'API Test' })).json();
  const story = await (
    await post(base, `/projects/${project.id}/stories`, { title: 'História 1' })
  ).json();
  const scene = await (
    await post(base, `/stories/${story.id}/scenes`, { title: 'Cena 1' })
  ).json();
  const character = await (
    await post(base, `/projects/${project.id}/characters`, { name: 'Ana' })
  ).json();
  await post(base, `/stories/${story.id}/characters`, { characterId: character.id });
  const clip = await (
    await post(base, `/scenes/${scene.id}/clips`, { prompt: 'plano de abertura' })
  ).json();
  await post(base, `/clips/${clip.id}/characters/${character.id}`);
  return { project, story, scene, character, clip };
}
