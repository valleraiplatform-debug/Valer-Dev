import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addCharacterToStory,
  attachCharacterToClip,
  createCharacter,
  createClip,
  createProject,
  createScene,
  createStory,
  recordAttemptReferences,
  registerCharacterBaseImage,
  registerClipAsset,
  resolveClipReferenceSet,
  startClipAttempt,
  toAttemptReferenceInputs,
  prisma,
} from '../dist/index.js';
import { disconnect, resetDatabase } from './helpers.mjs';

test.after(async () => disconnect());
test.before(async () => resetDatabase());

/**
 * Cenário:
 *   Story 1 — Cena 1: k1, k2 | Cena 2: k3
 *   Story 2 (mesmo projeto) — Cena 1: k4
 * Personagens: Ana (imagem-base v1), Beto (sem imagem no início, depois v1).
 * As chaves de asset levam prefixo único — assetKey é globalmente única.
 */
let cenarioSeq = 0;
async function makeScenario() {
  const prefix = `ref-${++cenarioSeq}`;
  const project = await createProject({ name: `Referências ${prefix}` });

  const story1 = await createStory(project.id, { title: 'S1' });
  const cena1 = await createScene(story1.id, { title: 'C1' });
  const cena2 = await createScene(story1.id, { title: 'C2' });

  const story2 = await createStory(project.id, { title: 'S2' });
  const cenaS2 = await createScene(story2.id, { title: 'C1 da S2' });

  const ana = await createCharacter(project.id, { name: 'Ana' });
  const beto = await createCharacter(project.id, { name: 'Beto' });
  await addCharacterToStory(story1.id, ana.id);
  await addCharacterToStory(story1.id, beto.id);

  const baseAna = await registerCharacterBaseImage(ana.id, {
    assetKey: `${prefix}/ana-base-v1.png`,
  });

  const k1 = await createClip(cena1.id, { prompt: 'k1' });
  const k2 = await createClip(cena1.id, { prompt: 'k2' });
  const k3 = await createClip(cena2.id, { prompt: 'k3' });
  const k4 = await createClip(cenaS2.id, { prompt: 'k4 da S2' });

  await attachCharacterToClip(k1.id, ana.id);
  await attachCharacterToClip(k2.id, ana.id);
  await attachCharacterToClip(k2.id, beto.id);

  return { project, story1, story2, ana, beto, baseAna, k1, k2, k3, k4, prefix };
}

test('referências: imagens-base dos anexados; primeiro clip sem histórico', async () => {
  const { k1, ana, prefix } = await makeScenario();

  const set = await resolveClipReferenceSet(k1.id);
  assert.equal(set.characters.length, 1);
  assert.equal(set.characters[0].characterId, ana.id);
  assert.equal(set.characters[0].asset.assetKey, `${prefix}/ana-base-v1.png`);
  assert.equal(set.previousApprovedFrame, null); // primeiro clip da primeira cena
  assert.equal(set.derivedImage, null);
});

test('frame aprovado do predecessor imediato na MESMA cena', async () => {
  const { k1, k2, prefix } = await makeScenario();

  await registerClipAsset(k1.id, 'CLIP_APPROVED_FRAME', {
    assetKey: `${prefix}/frames-k1-aprovado-1.png`,
  });

  const set2 = await resolveClipReferenceSet(k2.id);
  assert.ok(set2.previousApprovedFrame);
  assert.equal(set2.previousApprovedFrame.assetKey, `${prefix}/frames-k1-aprovado-1.png`);
  // Beto está anexado a k2 mas não tem imagem-base — não se inventa referência.
  assert.equal(set2.characters.length, 1);
});

test('continuidade atravessa cenas DENTRO da mesma Story (último clip da cena anterior)', async () => {
  const { k2, k3, prefix } = await makeScenario();

  // k3 abre a Cena 2 → predecessor é o ÚLTIMO clip da Cena 1 (k2).
  await registerClipAsset(k2.id, 'CLIP_APPROVED_FRAME', {
    assetKey: `${prefix}/frames-k2-aprovado-1.png`,
  });

  const set3 = await resolveClipReferenceSet(k3.id);
  assert.ok(set3.previousApprovedFrame);
  assert.equal(set3.previousApprovedFrame.assetKey, `${prefix}/frames-k2-aprovado-1.png`);
});

test('predecessor imediato sem frame aprovado → null (nunca procurar mais atrás)', async () => {
  const { k1, k2, k3, prefix } = await makeScenario();

  // k1 tem frame aprovado, mas k2 (predecessor IMEDIATO de k3) não tem.
  await registerClipAsset(k1.id, 'CLIP_APPROVED_FRAME', {
    assetKey: `${prefix}/frames-k1-aprovado-sozinho.png`,
  });

  const set3 = await resolveClipReferenceSet(k3.id);
  // k2 não tem frame aprovado → null, mesmo que k1 (mais atrás) o tenha.
  assert.equal(set3.previousApprovedFrame, null);

  // Agora com frame em k2 → usa-o.
  await registerClipAsset(k2.id, 'CLIP_APPROVED_FRAME', {
    assetKey: `${prefix}/frames-k2-aprovado-final.png`,
  });
  const set3b = await resolveClipReferenceSet(k3.id);
  assert.equal(set3b.previousApprovedFrame.assetKey, `${prefix}/frames-k2-aprovado-final.png`);
});

test('imagem derivada mais recente do próprio clip', async () => {
  const { k1, prefix } = await makeScenario();

  await registerClipAsset(k1.id, 'CLIP_DERIVED', {
    assetKey: `${prefix}/derived-k1-v1.png`,
  });
  await registerClipAsset(k1.id, 'CLIP_DERIVED', {
    assetKey: `${prefix}/derived-k1-v2.png`,
    metadata: { note: 'iluminação ajustada' },
  });

  const set = await resolveClipReferenceSet(k1.id);
  assert.ok(set.derivedImage);
  assert.equal(set.derivedImage.assetKey, `${prefix}/derived-k1-v2.png`);
});

test('NUNCA atravessa Stories: clip da Story 2 não herda referências da Story 1', async () => {
  const { k4 } = await makeScenario();

  const set4 = await resolveClipReferenceSet(k4.id);
  assert.equal(set4.characters.length, 0); // nenhum anexado
  assert.equal(set4.previousApprovedFrame, null); // primeira cena da Story 2
  assert.equal(set4.derivedImage, null);
});

test('snapshots por tentativa: append-only, regeneração preserva histórico', async () => {
  const { k1, ana, prefix } = await makeScenario();

  // Tentativa 1 (USER): snapshot com a imagem-base v1.
  const attempt1 = await startClipAttempt(k1.id, {
    trigger: 'USER',
    bullmqJobId: 'ref-job:1',
  });
  const set1 = await resolveClipReferenceSet(k1.id);
  const snap1 = await recordAttemptReferences(
    attempt1.id,
    toAttemptReferenceInputs(set1),
  );
  assert.equal(snap1.length, 1);
  assert.equal(snap1[0].assetKeySnapshot, `${prefix}/ana-base-v1.png`);
  assert.equal(snap1[0].type, 'CHARACTER_BASE');
  assert.equal(snap1[0].characterId, ana.id);

  // Substitui a imagem-base da Ana por v2.
  await registerCharacterBaseImage(ana.id, { assetKey: `${prefix}/ana-base-v2.png` });

  // Tentativa 2: snapshot novo com v2.
  const attempt2 = await startClipAttempt(k1.id, {
    trigger: 'USER',
    bullmqJobId: 'ref-job:2',
  });
  const set2 = await resolveClipReferenceSet(k1.id);
  const snap2 = await recordAttemptReferences(
    attempt2.id,
    toAttemptReferenceInputs(set2),
  );
  assert.equal(snap2[0].assetKeySnapshot, `${prefix}/ana-base-v2.png`);

  // Histórico da tentativa 1 CONTINUA com a chave v1 — imutável.
  const refs1 = await prisma.clipAttemptReference.findMany({
    where: { attemptId: attempt1.id },
  });
  assert.equal(refs1.length, 1);
  assert.equal(refs1[0].assetKeySnapshot, `${prefix}/ana-base-v1.png`);

  const historico = await prisma.clipAttempt.findMany({
    where: { clipId: k1.id },
    orderBy: { attempt: 'asc' },
    include: { references: true },
  });
  assert.equal(historico.length, 2);
  assert.equal(historico[0].references[0].assetKeySnapshot, `${prefix}/ana-base-v1.png`);
  assert.equal(historico[1].references[0].assetKeySnapshot, `${prefix}/ana-base-v2.png`);
});

test('recordAttemptReferences é idempotente e valida a tentativa', async () => {
  const { k1, prefix } = await makeScenario();
  const attempt = await startClipAttempt(k1.id, { trigger: 'USER' });

  const set = await resolveClipReferenceSet(k1.id);
  const inputs = toAttemptReferenceInputs(set);
  const primeira = await recordAttemptReferences(attempt.id, inputs);
  const segunda = await recordAttemptReferences(attempt.id, inputs);
  assert.equal(primeira.length, segunda.length);
  assert.deepEqual(
    primeira.map((r) => r.id).sort(),
    segunda.map((r) => r.id).sort(),
  );

  await assert.rejects(
    () => recordAttemptReferences('attempt-fantasma', inputs),
    /não existe/,
  );
  assert.deepEqual(await recordAttemptReferences(attempt.id, []), []);
});
