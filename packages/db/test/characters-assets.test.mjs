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
  detachCharacterFromClip,
  getCharacter,
  listCharacterBaseImages,
  listCharacters,
  listClipCharacters,
  listStoryCharacters,
  registerCharacterBaseImage,
  removeCharacterFromStory,
  prisma,
} from '../dist/index.js';
import { disconnect, resetDatabase } from './helpers.mjs';

test.after(async () => disconnect());
test.before(async () => resetDatabase());

async function makeStoryWithCharacter() {
  const project = await createProject({ name: `CH-${Date.now()}-${Math.random()}` });
  const story = await createStory(project.id, { title: 'H' });
  const scene = await createScene(story.id, { title: 'C' });
  const character = await createCharacter(project.id, {
    name: 'Nuno',
    description: 'Ficha: explorador, capa azul',
  });
  return { project, story, scene, character };
}

test('ficha do personagem + imagem-base oficial como Asset (só assetKey na DB)', async () => {
  const { project, character } = await makeStoryWithCharacter();

  const asset = await registerCharacterBaseImage(character.id, {
    assetKey: 'characters/base/nuno-v1.png',
    contentType: 'image/png',
    sizeBytes: 1024,
    metadata: { width: 512, height: 512 },
  });

  assert.equal(asset.kind, 'CHARACTER_BASE');
  assert.equal(asset.characterId, character.id);
  assert.equal(asset.assetKey, 'characters/base/nuno-v1.png');

  const atualizado = await getCharacter(character.id);
  assert.equal(atualizado.baseImage.assetKey, 'characters/base/nuno-v1.png');
  assert.equal(atualizado.description, 'Ficha: explorador, capa azul');

  const todos = await listCharacters(project.id);
  assert.equal(todos.length, 1);
  assert.equal(todos[0].baseImage.id, asset.id);
});

test('substituir a imagem-base mantém o histórico de assets', async () => {
  const { character } = await makeStoryWithCharacter();
  const v1 = await registerCharacterBaseImage(character.id, {
    assetKey: 'characters/base/sofia-v1.png',
  });
  const v2 = await registerCharacterBaseImage(character.id, {
    assetKey: 'characters/base/sofia-v2.png',
  });

  const oficial = await getCharacter(character.id);
  assert.equal(oficial.baseImageAssetId, v2.id);

  const historico = await listCharacterBaseImages(character.id);
  assert.deepEqual(
    historico.map((a) => a.assetKey),
    ['characters/base/sofia-v1.png', 'characters/base/sofia-v2.png'],
  );
  assert.notEqual(v1.id, v2.id);
});

test('assetKey duplicado é recusado (chave única no storage)', async () => {
  const { character } = await makeStoryWithCharacter();
  await registerCharacterBaseImage(character.id, { assetKey: 'assets/dup.png' });
  await assert.rejects(
    () => registerCharacterBaseImage(character.id, { assetKey: 'assets/dup.png' }),
    /Unique constraint/,
  );
});

test('personagem sem imagem-base: anexação funciona; resolução ignora-o', async () => {
  const { story, scene, character } = await makeStoryWithCharacter();
  await addCharacterToStory(story.id, character.id);
  const clip = await createClip(scene.id, { prompt: 'p' });

  const anexado = await attachCharacterToClip(clip.id, character.id);
  assert.equal(anexado.characterId, character.id);

  const lista = await listClipCharacters(clip.id);
  assert.equal(lista.length, 1);
  assert.equal(lista[0].character.baseImage, null);
});

test('anexação exige mesmo Project E associação à Story', async () => {
  const { project, story, scene, character } = await makeStoryWithCharacter();
  const clip = await createClip(scene.id, { prompt: 'p' });

  // 1) Personagem de outro Project → recusado.
  const outroProjeto = await createProject({ name: 'Outro' });
  const estranho = await createCharacter(outroProjeto.id, { name: 'Estranho' });
  await assert.rejects(
    () => attachCharacterToClip(clip.id, estranho.id),
    /outro Project/,
  );

  // 2) Mesmo Project, mas sem associação à Story → recusado.
  await assert.rejects(
    () => attachCharacterToClip(clip.id, character.id),
    /não está associado à Story/,
  );

  // 3) Associado à Story → aceite.
  await addCharacterToStory(story.id, character.id);
  await attachCharacterToClip(clip.id, character.id);

  // 4) Associação removida → nova anexação recusada (em outro clip).
  await removeCharacterFromStory(story.id, character.id);
  const clip2 = await createClip(scene.id, { prompt: 'p2' });
  await assert.rejects(
    () => attachCharacterToClip(clip2.id, character.id),
    /não está associado à Story/,
  );
});

test('anexação é idempotente; remoção funciona', async () => {
  const { story, scene, character } = await makeStoryWithCharacter();
  await addCharacterToStory(story.id, character.id);
  const clip = await createClip(scene.id, { prompt: 'p' });

  await attachCharacterToClip(clip.id, character.id);
  await attachCharacterToClip(clip.id, character.id); // segunda vez: sem duplicado

  assert.equal(await listClipCharacters(clip.id).then((l) => l.length), 1);

  const removidos = await detachCharacterFromClip(clip.id, character.id);
  assert.equal(removidos, 1);
  assert.equal(await listClipCharacters(clip.id).then((l) => l.length), 0);
});

test('associações à história: lista com imagem-base e remoção', async () => {
  const { story, character } = await makeStoryWithCharacter();
  await registerCharacterBaseImage(character.id, { assetKey: 'ch/base/marta.png' });
  await addCharacterToStory(story.id, character.id);
  await addCharacterToStory(story.id, character.id); // idempotente

  const uso = await listStoryCharacters(story.id);
  assert.equal(uso.length, 1);
  assert.equal(uso[0].character.baseImage.assetKey, 'ch/base/marta.png');

  await removeCharacterFromStory(story.id, character.id);
  assert.equal((await listStoryCharacters(story.id)).length, 0);
});

test('associação de personagem a história exige mesmo Project', async () => {
  const { story, character } = await makeStoryWithCharacter();
  const outroProjeto = await createProject({ name: 'Outro CH' });
  const estranho = await createCharacter(outroProjeto.id, { name: 'X' });

  await assert.rejects(
    () => addCharacterToStory(story.id, estranho.id),
    /outro Project/,
  );
  // O próprio personagem do projeto associa-se bem:
  await addCharacterToStory(story.id, character.id);
  assert.equal((await listStoryCharacters(story.id)).length, 1);
});

test('clip inexistente ou personagem inexistente: erros claros', async () => {
  const { character } = await makeStoryWithCharacter();
  await assert.rejects(() => attachCharacterToClip('clip-fantasma', character.id), /não existe/);
  await assert.rejects(
    () => attachCharacterToClip('clip-fantasma', 'ch-fantasma'),
    /não existe/,
  );
});
