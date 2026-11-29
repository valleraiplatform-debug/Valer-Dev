import { prisma } from './client.js';

/**
 * Lista clips pela ORDEM NARRATIVA —
 * (story.index, scene.index, narrativePosition).
 *
 * REGRA DE OURO: a ordenação nunca usa createdAt, updatedAt ou estado de
 * geração, garantindo que um clip gerado mais tarde nunca aparece antes de
 * um clip anterior.
 */
export async function listClipsInNarrativeOrder(filter?: {
  sceneId?: string;
  storyId?: string;
}) {
  return prisma.clip.findMany({
    where: {
      ...(filter?.sceneId ? { sceneId: filter.sceneId } : {}),
      ...(filter?.storyId ? { scene: { storyId: filter.storyId } } : {}),
    },
    orderBy: [
      { scene: { story: { index: 'asc' } } },
      { scene: { index: 'asc' } },
      { narrativePosition: 'asc' },
    ],
    include: {
      scene: { select: { index: true, storyId: true, story: { select: { index: true } } } },
      attempts: { orderBy: { attempt: 'asc' } },
    },
  });
}

/** Devolve o próximo número sequencial disponível para um clip na cena. */
export async function nextClipNumber(sceneId: string): Promise<number> {
  const last = await prisma.clip.findFirst({
    where: { sceneId },
    orderBy: { number: 'desc' },
    select: { number: true },
  });
  return (last?.number ?? 0) + 1;
}

/**
 * Cria um clip numa cena — ESTRATÉGIA APPEND-ONLY.
 *
 * Transacional e seguro contra concorrência: um advisory lock por cena
 * serializa a atribuição de `number` e `narrativePosition` (ambos o próximo
 * sequencial). A posição narrativa é atribuída UMA ÚNICA VEZ, aqui, e nunca
 * mais é alterada — a conclusão/falha/repetição da geração não a toca.
 */
export async function createClip(sceneId: string, input: { prompt: string }) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`clip-index:${sceneId}`}))`;

    const scene = await tx.scene.findUnique({
      where: { id: sceneId },
      select: { id: true },
    });
    if (!scene) throw new Error(`Cena ${sceneId} não existe.`);

    const last = await tx.clip.findFirst({
      where: { sceneId },
      orderBy: { number: 'desc' },
      select: { number: true, narrativePosition: true },
    });

    return tx.clip.create({
      data: {
        sceneId,
        number: (last?.number ?? 0) + 1,
        narrativePosition: (last?.narrativePosition ?? 0) + 1,
        prompt: input.prompt,
      },
    });
  });
}

/** Clip por id, com cena, tentativas, personagens e assets. */
export function getClip(id: string) {
  return prisma.clip.findUnique({
    where: { id },
    include: {
      scene: { include: { story: true } },
      attempts: { orderBy: { attempt: 'asc' } },
      characters: { include: { character: { include: { baseImage: true } } } },
      assets: { orderBy: { createdAt: 'desc' } },
    },
  });
}

/** Clips de uma cena pela ordem narrativa, com personagens e imagens-base. */
export function listClipsByScene(sceneId: string) {
  return prisma.clip.findMany({
    where: { sceneId },
    orderBy: { narrativePosition: 'asc' },
    include: {
      characters: { include: { character: { include: { baseImage: true } } } },
    },
  });
}

/**
 * Anexa EXPLICITAMENTE um personagem a um clip (regra central — nada presume
 * presenças). Validação transacional:
 *   1. o personagem pertence ao MESMO Project do clip;
 *   2. o personagem está associado à Story da cena.
 * Idempotente: anexar duas vezes não cria duplicados.
 */
export async function attachCharacterToClip(clipId: string, characterId: string) {
  return prisma.$transaction(async (tx) => {
    const clip = await tx.clip.findUnique({
      where: { id: clipId },
      select: {
        id: true,
        scene: {
          select: {
            storyId: true,
            story: { select: { projectId: true } },
          },
        },
      },
    });
    if (!clip) throw new Error(`Clip ${clipId} não existe.`);

    const character = await tx.character.findUnique({
      where: { id: characterId },
      select: { id: true, projectId: true },
    });
    if (!character) throw new Error(`Personagem ${characterId} não existe.`);

    if (character.projectId !== clip.scene.story.projectId) {
      throw new Error(
        `Personagem ${characterId} pertence a outro Project — anexação recusada.`,
      );
    }

    const uso = await tx.storyCharacter.findUnique({
      where: {
        storyId_characterId: { storyId: clip.scene.storyId, characterId },
      },
    });
    if (!uso) {
      throw new Error(
        `Personagem ${characterId} não está associado à Story da cena — anexação recusada.`,
      );
    }

    await tx.clipCharacter.upsert({
      where: { clipId_characterId: { clipId, characterId } },
      create: { clipId, characterId },
      update: {},
    });

    return tx.clipCharacter.findUniqueOrThrow({
      where: { clipId_characterId: { clipId, characterId } },
      include: { character: { include: { baseImage: true } } },
    });
  });
}

/** Remove a aparição de um personagem num clip. */
export async function detachCharacterFromClip(
  clipId: string,
  characterId: string,
): Promise<number> {
  const res = await prisma.clipCharacter.deleteMany({
    where: { clipId, characterId },
  });
  return res.count;
}

/** Personagens explicitamente anexados a um clip, com imagens-base. */
export function listClipCharacters(clipId: string) {
  return prisma.clipCharacter.findMany({
    where: { clipId },
    orderBy: { character: { name: 'asc' } },
    include: { character: { include: { baseImage: true } } },
  });
}
