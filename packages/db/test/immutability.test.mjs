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
  finishClipAttempt,
  recordAttemptReferences,
  registerCharacterBaseImage,
  registerClipAsset,
  resolveClipReferenceSet,
  retireAsset,
  startClipAttempt,
  toAttemptReferenceInputs,
  prisma,
} from '../dist/index.js';
import { disconnect, resetDatabase } from './helpers.mjs';

test.after(async () => disconnect());
test.before(async () => resetDatabase());

let seq = 0;
/** Cenário completo: personagem com imagem-base anexado a um clip. */
async function makeScenario() {
  const prefix = `imm-${++seq}`;
  const project = await createProject({ name: `Imutabilidade ${prefix}` });
  const story = await createStory(project.id, { title: 'S' });
  const scene = await createScene(story.id, { title: 'C' });
  const character = await createCharacter(project.id, { name: 'Ana' });
  const base = await registerCharacterBaseImage(character.id, {
    assetKey: `${prefix}/ana-base-v1.png`,
  });
  await addCharacterToStory(story.id, character.id);
  const clip = await createClip(scene.id, { prompt: 'p' });
  await attachCharacterToClip(clip.id, character.id);
  const attempt = await startClipAttempt(clip.id, {
    trigger: 'USER',
    bullmqJobId: `${prefix}:job:1`,
  });
  const set = await resolveClipReferenceSet(clip.id);
  const refs = await recordAttemptReferences(
    attempt.id,
    toAttemptReferenceInputs(set),
  );
  return { prefix, project, story, scene, character, base, clip, attempt, refs };
}

test('eliminar um Asset referenciado por snapshots é rejeitado pela FK', async () => {
  const { base, refs } = await makeScenario();
  assert.equal(refs.length, 1); // referência registada

  await assert.rejects(
    () => prisma.asset.delete({ where: { id: base.id } }),
    (e) => {
      assert.equal(e.code, 'P2003'); // Foreign key constraint failed (RESTRICT)
      return true;
    },
  );

  // A referência histórica permanece — nada foi apagado.
  const vivas = await prisma.clipAttemptReference.count();
  assert.ok(vivas >= 1);
});

test('retireAsset: soft delete — registo mantido, assetKey reservada, idempotente', async () => {
  const { prefix, project, base } = await makeScenario();

  const retirado = await retireAsset(base.id);
  assert.ok(retirado.deletedAt instanceof Date);

  // O registo NÃO é apagado.
  const naDb = await prisma.asset.findUnique({ where: { id: base.id } });
  assert.ok(naDb);
  assert.equal(naDb.assetKey, `${prefix}/ana-base-v1.png`);

  // A assetKey permanece reservada — registar a mesma chave é recusado.
  const irma = await createCharacter(project.id, { name: 'Berta' });
  await assert.rejects(
    () =>
      registerCharacterBaseImage(irma.id, {
        assetKey: `${prefix}/ana-base-v1.png`,
      }),
    /Unique constraint/,
  );

  // Idempotente: retirar de novo não falha nem muda deletedAt.
  const segundaVez = await retireAsset(base.id);
  assert.equal(segundaVez.deletedAt.getTime(), retirado.deletedAt.getTime());
});

test('assets retirados deixam de ser usados em NOVAS resoluções; snapshots antigos intactos', async () => {
  const { prefix, base, clip, attempt } = await makeScenario();

  // Antes da retirada: a resolução usa a imagem-base v1.
  const antes = await resolveClipReferenceSet(clip.id);
  assert.equal(antes.characters.length, 1);
  assert.equal(antes.characters[0].asset.id, base.id);

  await retireAsset(base.id);

  // Depois da retirada: novas resoluções ignoram o asset.
  const depois = await resolveClipReferenceSet(clip.id);
  assert.equal(depois.characters.length, 0);

  // O snapshot da tentativa anterior mantém-se EXATAMENTE como estava.
  const refs = await prisma.clipAttemptReference.findMany({
    where: { attemptId: attempt.id },
  });
  assert.equal(refs.length, 1);
  assert.equal(refs[0].assetKeySnapshot, `${prefix}/ana-base-v1.png`);
  assert.equal(refs[0].assetId, base.id);
});

test('frame aprovado retirado: novas resoluções passam a null; snapshot mantém a chave', async () => {
  const { prefix, scene, clip, attempt } = await makeScenario();

  // Clip seguinte (predecessor do seu ponto de vista: o clip do cenário).
  const clip2 = await createClip(scene.id, { prompt: 'p2' });

  // Frame aprovado no clip 1 → usado como PREVIOUS_CLIP_FRAME na tentativa 2.
  const frame = await registerClipAsset(clip.id, 'CLIP_APPROVED_FRAME', {
    assetKey: `${prefix}/frame-aprovado.png`,
  });
  const attempt2 = await startClipAttempt(clip2.id, {
    trigger: 'USER',
    bullmqJobId: `${prefix}:job:2`,
  });
  const set2 = await resolveClipReferenceSet(clip2.id);
  assert.equal(set2.previousApprovedFrame?.id, frame.id);
  const refs2 = await recordAttemptReferences(
    attempt2.id,
    toAttemptReferenceInputs(set2),
  );
  assert.equal(refs2.length, 1);
  assert.equal(refs2[0].type, 'PREVIOUS_CLIP_FRAME');
  assert.equal(refs2[0].assetKeySnapshot, `${prefix}/frame-aprovado.png`);

  // Retira o frame → novas resoluções deixam de o usar.
  await retireAsset(frame.id);
  const depois = await resolveClipReferenceSet(clip2.id);
  assert.equal(depois.previousApprovedFrame, null);

  // O snapshot da tentativa 2 mantém a chave exata usada na altura.
  const vivas = await prisma.clipAttemptReference.findMany({
    where: { attemptId: attempt2.id },
  });
  assert.equal(vivas.length, 1);
  assert.equal(vivas[0].assetKeySnapshot, `${prefix}/frame-aprovado.png`);
  // E o próprio frame apagado do uso continua na DB.
  assert.ok(await prisma.asset.findUnique({ where: { id: frame.id } }));
});

test('apagar um Character com Assets associados é bloqueado (RESTRICT)', async () => {
  const { character, base } = await makeScenario();

  await assert.rejects(
    () => prisma.character.delete({ where: { id: character.id } }),
    (e) => {
      assert.equal(e.code, 'P2003');
      return true;
    },
  );

  // Nem o character, nem o asset, nem o histórico sofreram alteração.
  assert.ok(await prisma.character.findUnique({ where: { id: character.id } }));
  assert.ok(await prisma.asset.findUnique({ where: { id: base.id } }));
});

test('tentativas concluídas e respetivas referências continuam intactas', async () => {
  const { prefix, base, attempt, character } = await makeScenario();

  // Conclui a tentativa.
  await finishClipAttempt(attempt.id, { status: 'GENERATED' });

  // Retira a imagem-base e substitui-a por v2.
  await retireAsset(base.id);
  await registerCharacterBaseImage(character.id, {
    assetKey: `${prefix}/ana-base-v2.png`,
  });

  // A tentativa concluída mantém resultado e referências originais.
  const tentativa = await prisma.clipAttempt.findUnique({
    where: { id: attempt.id },
    include: { references: true },
  });
  assert.equal(tentativa.status, 'GENERATED');
  assert.ok(tentativa.finishedAt instanceof Date);
  assert.equal(tentativa.references.length, 1);
  assert.equal(
    tentativa.references[0].assetKeySnapshot,
    `${prefix}/ana-base-v1.png`,
  );

  // Refecho continua a ser no-op.
  const refecho = await finishClipAttempt(attempt.id, {
    status: 'FAILED',
    error: 'não pode aplicar-se',
  });
  assert.equal(refecho, 0);
  const intacta = await prisma.clipAttempt.findUnique({
    where: { id: attempt.id },
  });
  assert.equal(intacta.status, 'GENERATED');
  assert.equal(intacta.error, null);
});
