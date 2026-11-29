import { prisma } from './client.js';
import type { Asset, AssetReferenceType } from '@prisma/client';

/** Conjunto de referências visuais de um clip (regra de imagens-base). */
export interface ClipReferenceSet {
  /** Imagens-base oficiais dos personagens explicitamente anexados ao clip. */
  characters: Array<{ characterId: string; characterName: string; asset: Asset }>;
  /**
   * Último frame aprovado do clip IMEDIATAMENTE anterior na MESMA Story
   * (atravessa cenas; nunca sai da Story nem do Project).
   * null quando não existe — nunca se inventam referências.
   */
  previousApprovedFrame: Asset | null;
  /** Imagem derivada mais recente do próprio clip (null se não existir). */
  derivedImage: Asset | null;
}

/**
 * Resolve o conjunto de referências visuais de um clip:
 *   1. imagens-base oficiais dos personagens anexados (ClipCharacter);
 *   2. último frame aprovado do predecessor imediato na ordem narrativa da
 *      MESMA Story — clip de posição anterior na cena; se o clip é o nº 1 da
 *      cena, o último clip da cena imediatamente anterior. Se o predecessor
 *      imediato não tiver frame aprovado, devolve null (não procura mais atrás);
 *   3. imagem derivada mais recente do próprio clip.
 *
 * É a mesma fonte que o worker registará como snapshot em cada tentativa —
 * resolução e rastreio partilham esta função.
 */
export async function resolveClipReferenceSet(
  clipId: string,
): Promise<ClipReferenceSet> {
  const clip = await prisma.clip.findUnique({
    where: { id: clipId },
    select: {
      id: true,
      sceneId: true,
      narrativePosition: true,
      scene: { select: { id: true, index: true, storyId: true } },
    },
  });
  if (!clip) throw new Error(`Clip ${clipId} não existe.`);

  // 1) Imagens-base oficiais dos personagens explicitamente anexados.
  const attachments = await prisma.clipCharacter.findMany({
    where: { clipId },
    orderBy: { character: { name: 'asc' } },
    include: { character: { include: { baseImage: true } } },
  });
  const characters: ClipReferenceSet['characters'] = [];
  for (const a of attachments) {
    // Sem imagem-base, ou imagem-base retirada (soft delete): não se inventa.
    if (!a.character.baseImage || a.character.baseImage.deletedAt) continue;
    characters.push({
      characterId: a.character.id,
      characterName: a.character.name,
      asset: a.character.baseImage,
    });
  }

  // 2) Frame aprovado do predecessor imediato (mesma Story, sempre).
  const predecessor = await findImmediatePredecessor(clip);
  const previousApprovedFrame = predecessor
    ? await latestClipAsset(predecessor.id, 'CLIP_APPROVED_FRAME')
    : null;

  // 3) Imagem derivada mais recente do próprio clip.
  const derivedImage = await latestClipAsset(clipId, 'CLIP_DERIVED');

  return { characters, previousApprovedFrame, derivedImage };
}

/** Dados mínimos do clip necessários para encontrar o predecessor. */
interface ClipForPredecessor {
  sceneId: string;
  narrativePosition: number;
  scene: { index: number; storyId: string };
}

/**
 * Predecessor imediato na ordem narrativa, CONFINADO à mesma Story:
 * posição anterior na mesma cena; se o clip abre a cena, o último clip da
 * cena imediatamente anterior. Nunca atravessa Stories ou Projects.
 */
async function findImmediatePredecessor(
  clip: ClipForPredecessor,
): Promise<{ id: string } | null> {
  if (clip.narrativePosition > 1) {
    return prisma.clip.findFirst({
      where: {
        sceneId: clip.sceneId,
        narrativePosition: clip.narrativePosition - 1,
      },
      select: { id: true },
    });
  }

  const previousScene = await prisma.scene.findFirst({
    where: { storyId: clip.scene.storyId, index: clip.scene.index - 1 },
    select: { id: true },
  });
  if (!previousScene) return null;

  return prisma.clip.findFirst({
    where: { sceneId: previousScene.id },
    orderBy: { narrativePosition: 'desc' },
    select: { id: true },
  });
}

/** Asset mais recente de um clip para um dado tipo — ignora retirados. */
async function latestClipAsset(
  clipId: string,
  kind: 'CLIP_APPROVED_FRAME' | 'CLIP_DERIVED',
): Promise<Asset | null> {
  return prisma.asset.findFirst({
    where: { clipId, kind, deletedAt: null },
    orderBy: { createdAt: 'desc' },
  });
}

/** Referência a registar no snapshot de uma tentativa. */
export interface AttemptReferenceInput {
  type: AssetReferenceType;
  assetId: string;
  /** Chave EXATA do asset usada na tentativa — imutável (snapshot). */
  assetKey: string;
  characterId?: string;
}

/**
 * Converte um conjunto de referências resolvido nos inputs de snapshot:
 * CHARACTER_BASE por personagem, PREVIOUS_CLIP_FRAME e CLIP_DERIVED.
 * (Partilhado pela API e pelo worker — a rastreabilidade tem uma única fonte.)
 */
export function toAttemptReferenceInputs(
  set: ClipReferenceSet,
): AttemptReferenceInput[] {
  const inputs: AttemptReferenceInput[] = [];
  for (const c of set.characters) {
    inputs.push({
      type: 'CHARACTER_BASE',
      assetId: c.asset.id,
      assetKey: c.asset.assetKey,
      characterId: c.characterId,
    });
  }
  if (set.previousApprovedFrame) {
    inputs.push({
      type: 'PREVIOUS_CLIP_FRAME',
      assetId: set.previousApprovedFrame.id,
      assetKey: set.previousApprovedFrame.assetKey,
    });
  }
  if (set.derivedImage) {
    inputs.push({
      type: 'CLIP_DERIVED',
      assetId: set.derivedImage.id,
      assetKey: set.derivedImage.assetKey,
    });
  }
  return inputs;
}

/**
 * Registra o snapshot append-only das referências usadas por uma tentativa.
 *
 * GARANTIAS: nunca modifica nem apaga snapshots de tentativas anteriores;
 * substituições posteriores de imagens-base não afetam o histórico, porque a
 * chave exata fica preservada em `assetKeySnapshot`. Idempotente por
 * (attemptId, type, characterId, assetId).
 */
export async function recordAttemptReferences(
  attemptId: string,
  refs: readonly AttemptReferenceInput[],
) {
  if (refs.length === 0) return [];

  const attempt = await prisma.clipAttempt.findUnique({
    where: { id: attemptId },
    select: { id: true },
  });
  if (!attempt) throw new Error(`Tentativa ${attemptId} não existe.`);

  return prisma.$transaction(async (tx) => {
    const recorded = [];
    for (const ref of refs) {
      const existing = await tx.clipAttemptReference.findFirst({
        where: {
          attemptId,
          type: ref.type,
          assetId: ref.assetId,
          characterId: ref.characterId ?? null,
        },
      });
      if (existing) {
        recorded.push(existing);
        continue;
      }
      recorded.push(
        await tx.clipAttemptReference.create({
          data: {
            attemptId,
            type: ref.type,
            assetId: ref.assetId,
            assetKeySnapshot: ref.assetKey,
            ...(ref.characterId ? { characterId: ref.characterId } : {}),
          },
        }),
      );
    }
    return recorded;
  });
}
