import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createCharacter,
  createClip,
  createProject,
  createScene,
  createStory,
  getCharacter,
  getClip,
  getProject,
  getScene,
  getStory,
  listScenes,
  listStories,
  prisma,
} from '../dist/index.js';
import { disconnect, resetDatabase } from './helpers.mjs';

test.after(async () => disconnect());
test.before(async () => resetDatabase());

test('cria Project → Story → Scene → Clip com índices e prompt corretos', async () => {
  const project = await createProject({ name: 'Aurora', description: 'Série' });
  assert.ok(project.id);
  assert.equal(project.name, 'Aurora'); // nomes podem repetir-se — sem restrição

  const story = await createStory(project.id, {
    title: 'Episódio 1',
    synopsis: 'O começo',
  });
  assert.equal(story.index, 1);

  const scene = await createScene(story.id, { title: 'Abertura' });
  assert.equal(scene.index, 1);

  const clip = await createClip(scene.id, { prompt: 'Plano geral ao amanhecer' });
  assert.equal(clip.number, 1);
  assert.equal(clip.narrativePosition, 1);
  assert.equal(clip.prompt, 'Plano geral ao amanhecer');
  assert.equal(clip.status, 'PENDING');
});

test('índices de história são sequenciais por projeto; cenas por história', async () => {
  const p1 = await createProject({ name: 'P1' });
  const p2 = await createProject({ name: 'P1' }); // nome duplicado — permitido

  const s1a = await createStory(p1.id, { title: 'H1' });
  const s1b = await createStory(p1.id, { title: 'H2' });
  const s2a = await createStory(p2.id, { title: 'H1' });
  assert.deepEqual(
    [s1a.index, s1b.index, s2a.index],
    [1, 2, 1],
    'índice de história reinicia por projeto',
  );

  const c1a = await createScene(s1a.id, { title: 'Cena' });
  const c1b = await createScene(s1a.id, { title: 'Cena' });
  const c2a = await createScene(s1b.id, { title: 'Cena' });
  assert.deepEqual([c1a.index, c1b.index, c2a.index], [1, 2, 1]);

  const cenas = await listScenes(s1a.id);
  assert.equal(cenas.length, 2);
  const historias = await listStories(p1.id);
  assert.deepEqual(historias.map((h) => h.index), [1, 2]);
});

test('números e posições narrativas dos clips são sequenciais por cena', async () => {
  const project = await createProject({ name: 'Seq' });
  const story = await createStory(project.id, { title: 'H' });
  const scene = await createScene(story.id, { title: 'C' });

  const a = await createClip(scene.id, { prompt: 'a' });
  const b = await createClip(scene.id, { prompt: 'b' });
  const c = await createClip(scene.id, { prompt: 'c' });
  assert.deepEqual(
    [a, b, c].map((x) => [x.number, x.narrativePosition]),
    [[1, 1], [2, 2], [3, 3]],
  );
});

test('leitura agregada: getProject/getStory/getScene/getClip/getCharacter', async () => {
  const project = await createProject({ name: 'Leitura' });
  const story = await createStory(project.id, { title: 'H' });
  const scene = await createScene(story.id, { title: 'C' });
  const clip = await createClip(scene.id, { prompt: 'p' });
  const character = await createCharacter(project.id, {
    name: 'Ana',
    description: 'Protagonista',
  });

  const p = await getProject(project.id);
  assert.equal(p.stories.length, 1);

  const s = await getStory(story.id);
  assert.equal(s.project.id, project.id);
  assert.equal(s.scenes.length, 1);
  assert.equal(s.characters.length, 0);

  const sc = await getScene(scene.id);
  assert.equal(sc.story.id, story.id);
  assert.equal(sc.clips.length, 1);

  const cl = await getClip(clip.id);
  assert.equal(cl.scene.story.id, story.id);
  assert.equal(cl.prompt, 'p');

  const ch = await getCharacter(character.id);
  assert.equal(ch.name, 'Ana');
  assert.equal(ch.baseImage, null);
});

test('cascade: apagar Project apaga histórias, cenas, clips e tentativas', async () => {
  const project = await createProject({ name: 'Cascade' });
  const story = await createStory(project.id, { title: 'H' });
  const scene = await createScene(story.id, { title: 'C' });
  const clip = await createClip(scene.id, { prompt: 'p' });

  await prisma.project.delete({ where: { id: project.id } });

  assert.equal(await prisma.story.count({ where: { id: story.id } }), 0);
  assert.equal(await prisma.scene.count({ where: { id: scene.id } }), 0);
  assert.equal(await prisma.clip.count({ where: { id: clip.id } }), 0);
});
