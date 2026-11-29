import { prisma } from './client.js';

/**
 * Cria uma cena numa história, atribuindo transacionalmente o próximo `index`
 * da história (advisory lock por história — seguro contra concorrência).
 */
export async function createScene(storyId: string, input: { title: string }) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`scene-index:${storyId}`}))`;

    const story = await tx.story.findUnique({
      where: { id: storyId },
      select: { id: true },
    });
    if (!story) throw new Error(`História ${storyId} não existe.`);

    const last = await tx.scene.findFirst({
      where: { storyId },
      orderBy: { index: 'desc' },
      select: { index: true },
    });

    return tx.scene.create({
      data: { storyId, index: (last?.index ?? 0) + 1, title: input.title },
    });
  });
}

/** Cena por id, com a história e os clips pela ordem narrativa. */
export function getScene(id: string) {
  return prisma.scene.findUnique({
    where: { id },
    include: {
      story: true,
      clips: { orderBy: { narrativePosition: 'asc' } },
    },
  });
}

/** Lista cenas de uma história pela ordem narrativa. */
export function listScenes(storyId: string) {
  return prisma.scene.findMany({
    where: { storyId },
    orderBy: { index: 'asc' },
  });
}
