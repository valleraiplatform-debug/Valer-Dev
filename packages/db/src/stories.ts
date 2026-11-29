import { prisma } from './client.js';

/**
 * Cria uma história, atribuindo transacionalmente o próximo `index` do projeto.
 * Um advisory lock por projeto serializa a atribuição — duas criações
 * concorrentes nunca produzem índices duplicados nem buracos.
 */
export async function createStory(
  projectId: string,
  input: { title: string; synopsis?: string },
) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`story-index:${projectId}`}))`;

    const last = await tx.story.findFirst({
      where: { projectId },
      orderBy: { index: 'desc' },
      select: { index: true },
    });

    return tx.story.create({
      data: {
        projectId,
        index: (last?.index ?? 0) + 1,
        title: input.title,
        ...(input.synopsis !== undefined ? { synopsis: input.synopsis } : {}),
      },
    });
  });
}

/** História por id, com personagens utilizados e cenas pela ordem narrativa. */
export function getStory(id: string) {
  return prisma.story.findUnique({
    where: { id },
    include: {
      project: true,
      characters: {
        include: { character: { include: { baseImage: true } } },
      },
      scenes: { orderBy: { index: 'asc' } },
    },
  });
}

/** Lista histórias de um projeto pela ordem de produção. */
export function listStories(projectId: string) {
  return prisma.story.findMany({
    where: { projectId },
    orderBy: { index: 'asc' },
  });
}

/**
 * Associa um personagem a uma história (utilização).
 * O personagem tem de pertencer ao MESMO Project — validado transacionalmente.
 * Idempotente: associar duas vezes não cria duplicados.
 */
export async function addCharacterToStory(storyId: string, characterId: string) {
  return prisma.$transaction(async (tx) => {
    const story = await tx.story.findUnique({
      where: { id: storyId },
      select: { id: true, projectId: true },
    });
    if (!story) throw new Error(`História ${storyId} não existe.`);

    const character = await tx.character.findUnique({
      where: { id: characterId },
      select: { id: true, projectId: true },
    });
    if (!character) throw new Error(`Personagem ${characterId} não existe.`);
    if (character.projectId !== story.projectId) {
      throw new Error(
        `Personagem ${characterId} pertence a outro Project — associação recusada.`,
      );
    }

    await tx.storyCharacter.upsert({
      where: { storyId_characterId: { storyId, characterId } },
      create: { storyId, characterId },
      update: {},
    });

    return tx.storyCharacter.findUniqueOrThrow({
      where: { storyId_characterId: { storyId, characterId } },
      include: { character: { include: { baseImage: true } } },
    });
  });
}

/** Remove a utilização de um personagem pela história. */
export async function removeCharacterFromStory(
  storyId: string,
  characterId: string,
): Promise<number> {
  const res = await prisma.storyCharacter.deleteMany({
    where: { storyId, characterId },
  });
  return res.count;
}

/** Personagens utilizados por uma história, com as respetivas imagens-base. */
export function listStoryCharacters(storyId: string) {
  return prisma.storyCharacter.findMany({
    where: { storyId },
    orderBy: { character: { name: 'asc' } },
    include: { character: { include: { baseImage: true } } },
  });
}
