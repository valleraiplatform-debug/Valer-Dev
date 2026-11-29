import { prisma } from './client.js';
import type { Asset, AssetKind } from '@prisma/client';

/** Tipos de asset que pertencem a um clip. */
export type ClipAssetKind = Extract<
  AssetKind,
  'CLIP_DERIVED' | 'CLIP_APPROVED_FRAME' | 'GENERATED_VIDEO'
>;

/**
 * Regista um asset ligado a um clip (imagem derivada, frame aprovado ou vídeo
 * gerado). Apenas assetKey + metadados — os ficheiros vivem no storage.
 */
export function registerClipAsset(
  clipId: string,
  kind: ClipAssetKind,
  input: {
    assetKey: string;
    contentType?: string;
    sizeBytes?: number;
    metadata?: unknown;
  },
): Promise<Asset> {
  return prisma.asset.create({
    data: {
      clipId,
      kind,
      assetKey: input.assetKey,
      ...(input.contentType !== undefined ? { contentType: input.contentType } : {}),
      ...(input.sizeBytes !== undefined ? { sizeBytes: input.sizeBytes } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata as object } : {}),
    },
  });
}

/**
 * Soft delete — retira um asset do uso.
 *
 * GARANTIAS: nunca apaga o registo; a assetKey permanece reservada (constraint
 * única — nunca é libertada nem reutilizada); os snapshots das tentativas
 * anteriores (assetKeySnapshot) permanecem intactos. Idempotente.
 */
export async function retireAsset(assetId: string): Promise<Asset> {
  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    select: { id: true, deletedAt: true },
  });
  if (!asset) throw new Error(`Asset ${assetId} não existe.`);
  if (asset.deletedAt) {
    return prisma.asset.findUniqueOrThrow({ where: { id: assetId } });
  }
  return prisma.asset.update({
    where: { id: assetId },
    data: { deletedAt: new Date() },
  });
}

/**
 * Histórico de imagens-base de um personagem — todas as que já foram oficiais.
 * A oficial corrente está em `Character.baseImage`. Inclui retiradas
 * (deletedAt visível) — é uma consulta de histórico/inspeção.
 */
export function listCharacterBaseImages(characterId: string) {
  return prisma.asset.findMany({
    where: { characterId, kind: 'CHARACTER_BASE' },
    orderBy: { createdAt: 'asc' },
  });
}

/** Assets de um clip, opcionalmente filtrados por tipo, do mais recente. */
export function listClipAssets(clipId: string, kind?: AssetKind) {
  return prisma.asset.findMany({
    where: { clipId, ...(kind ? { kind } : {}) },
    orderBy: { createdAt: 'desc' },
  });
}
