import {
  createProject,
  createScene,
  createStory,
  prisma,
} from '../dist/index.js';

/** Limpa todas as tabelas de domínio (CASCADE trata das dependências). */
export async function resetDatabase() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "GenerationOutbox", "ClipAttemptReference", "ClipAttempt", "ClipCharacter", ' +
      '"StoryCharacter", "Asset", "Clip", "Scene", "Character", "Story", "Project" CASCADE',
  );
}

/** Fixture base: Project → Story → Scene. */
export async function makeProjectStoryScene() {
  const project = await createProject({ name: 'Projeto Teste' });
  const story = await createStory(project.id, { title: 'História 1' });
  const scene = await createScene(story.id, { title: 'Cena 1' });
  return { project, story, scene };
}

export function disconnect() {
  return prisma.$disconnect();
}
