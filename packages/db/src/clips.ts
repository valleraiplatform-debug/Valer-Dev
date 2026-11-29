import { prisma } from './client.js';

/**
 * Lista clips pela ORDEM NARRATIVA — index da cena, depois narrativePosition.
 *
 * REGRA DE OURO: a ordenação nunca usa createdAt, updatedAt ou estado de
 * geração, garantindo que um clip gerado mais tarde nunca aparece antes de
 * um clip anterior.
 */
export async function listClipsInNarrativeOrder(sceneId?: string) {
  return prisma.clip.findMany({
    where: sceneId ? { sceneId } : undefined,
    orderBy: [{ scene: { index: 'asc' } }, { narrativePosition: 'asc' }],
    include: {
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
