import { prisma } from './client.js';

/** Cria um personagem (ficha) num projeto. */
export function createCharacter(
  projectId: string,
  input: { name: string; description?: string },
) {
  return prisma.character.create({
    data: {
      projectId,
      name: input.name,
      ...(input.description !== undefined ? { description: input.description } : {}),
    },
  });
}

/** Personagem por id, com imagem-base oficial, histórias e aparições. */
export function getCharacter(id: string) {
  return prisma.character.findUnique({
    where: { id },
    include: {
      baseImage: true,
      stories: { include: { story: true } },
      appearances: { include: { clip: true } },
    },
  });
}

/** Lista personagens de um projeto, com as imagens-base oficiais. */
export function listCharacters(projectId: string) {
  return prisma.character.findMany({
    where: { projectId },
    orderBy: { name: 'asc' },
    include: { baseImage: true },
  });
}

/**
 * Regista uma imagem-base para o personagem: cria o Asset (CHARACTER_BASE —
 * apenas assetKey + metadados, nunca bytes) e torna-o a imagem-base oficial.
 *
 * Substituição: registar outra imagem atualiza o ponteiro oficial; o asset
 * anterior e os snapshots das tentativas anteriores permanecem intactos
 * (histórico imutável).
 */
export async function registerCharacterBaseImage(
  characterId: string,
  input: {
    assetKey: string;
    contentType?: string;
    sizeBytes?: number;
    metadata?: unknown;
  },
) {
  return prisma.$transaction(async (tx) => {
    const character = await tx.character.findUnique({
      where: { id: characterId },
      select: { id: true },
    });
    if (!character) throw new Error(`Personagem ${characterId} não existe.`);

    const asset = await tx.asset.create({
      data: {
        assetKey: input.assetKey,
        kind: 'CHARACTER_BASE',
        characterId,
        ...(input.contentType !== undefined ? { contentType: input.contentType } : {}),
        ...(input.sizeBytes !== undefined ? { sizeBytes: input.sizeBytes } : {}),
        ...(input.metadata !== undefined ? { metadata: input.metadata as object } : {}),
      },
    });

    await tx.character.update({
      where: { id: characterId },
      data: { baseImageAssetId: asset.id },
    });

    return asset;
  });
}
