import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createCharacter,
  createClip,
  createProject,
  createScene,
  createStory,
  prisma,
  startClipAttempt,
} from '../dist/index.js';
import { disconnect, resetDatabase } from './helpers.mjs';

test.after(async () => disconnect());
test.before(async () => resetDatabase());

test('criação concorrente de clips: números e posições únicos, sem buracos', async () => {
  const project = await createProject({ name: 'Concorrência' });
  const story = await createStory(project.id, { title: 'H' });
  const scene = await createScene(story.id, { title: 'C' });

  const N = 8;
  const results = await Promise.allSettled(
    Array.from({ length: N }, (_, i) =>
      createClip(scene.id, { prompt: `clip ${i}` }),
    ),
  );

  const falhas = results.filter((r) => r.status === 'rejected');
  assert.deepEqual(
    falhas,
    [],
    `nenhuma criação deve falhar: ${JSON.stringify(falhas.map((f) => f.reason?.message))}`,
  );

  const clips = await prisma.clip.findMany({ where: { sceneId: scene.id } });
  assert.equal(clips.length, N);

  const numeros = clips.map((c) => c.number).sort((a, b) => a - b);
  const posicoes = clips.map((c) => c.narrativePosition).sort((a, b) => a - b);
  assert.deepEqual(numeros, Array.from({ length: N }, (_, i) => i + 1));
  assert.deepEqual(posicoes, Array.from({ length: N }, (_, i) => i + 1));
});

test('criação concorrente de histórias e cenas: índices sem colisões', async () => {
  const project = await createProject({ name: 'Concorrência 2' });
  const story = await createStory(project.id, { title: 'H' });

  const [historias, cenas] = await Promise.all([
    Promise.allSettled([
      createStory(project.id, { title: 'H2' }),
      createStory(project.id, { title: 'H3' }),
      createStory(project.id, { title: 'H4' }),
    ]),
    Promise.allSettled([
      createScene(story.id, { title: 'C2' }),
      createScene(story.id, { title: 'C3' }),
    ]),
  ]);

  for (const r of [...historias, ...cenas]) {
    assert.equal(r.status, 'fulfilled', r.reason?.message);
  }

  const idxHistorias = (
    await prisma.story.findMany({ where: { projectId: project.id } })
  ).map((s) => s.index);
  assert.deepEqual([...idxHistorias].sort((a, b) => a - b), [1, 2, 3, 4]);

  const idxCenas = (
    await prisma.scene.findMany({ where: { storyId: story.id } })
  ).map((s) => s.index);
  assert.deepEqual([...idxCenas].sort((a, b) => a - b), [1, 2]);
});

test('tentativas concorrentes do mesmo clip: sequencial sem duplicados', async () => {
  const project = await createProject({ name: 'Concorrência 3' });
  const story = await createStory(project.id, { title: 'H' });
  const scene = await createScene(story.id, { title: 'C' });
  const clip = await createClip(scene.id, { prompt: 'p' });

  const results = await Promise.allSettled([
    startClipAttempt(clip.id, { trigger: 'USER' }),
    startClipAttempt(clip.id, { trigger: 'USER' }),
    startClipAttempt(clip.id, { trigger: 'USER' }),
  ]);
  for (const r of results) assert.equal(r.status, 'fulfilled', r.reason?.message);

  const attempts = await prisma.clipAttempt.findMany({
    where: { clipId: clip.id },
  });
  assert.deepEqual(
    attempts.map((a) => a.attempt).sort((a, b) => a - b),
    [1, 2, 3],
  );
});

test('personagens concorrentes no mesmo projeto: sem colisões', async () => {
  const project = await createProject({ name: 'Concorrência 4' });
  const results = await Promise.allSettled([
    createCharacter(project.id, { name: 'A' }),
    createCharacter(project.id, { name: 'B' }),
    createCharacter(project.id, { name: 'C' }),
  ]);
  for (const r of results) assert.equal(r.status, 'fulfilled', r.reason?.message);
  assert.equal(
    await prisma.character.count({ where: { projectId: project.id } }),
    3,
  );
});
