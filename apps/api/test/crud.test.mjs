import test from 'node:test';
import assert from 'node:assert/strict';

import {
  startServer,
  resetDatabase,
  closeServer,
  post,
  get,
  del,
  makeFixture,
} from './helpers.mjs';

const { server, base } = startServer();
test.after(async () => closeServer(server));
test.before(async () => resetDatabase());

// ---------- Health ----------

test('GET /health: PostgreSQL e Redis reais', async () => {
  const res = await get(base, '/health');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, 'api');
  assert.equal(body.db, 'up');
  assert.equal(body.redis, 'up');
});

// ---------- Projects ----------

test('POST /projects cria; sem "name" → 400; GET lista e detalha; 404 em fantasma', async () => {
  const res = await post(base, '/projects', { name: 'Aurora', description: 'série' });
  assert.equal(res.status, 201);
  const project = await res.json();
  assert.equal(project.name, 'Aurora');

  const semNome = await post(base, '/projects', { description: 'x' });
  assert.equal(semNome.status, 400);
  const err = await semNome.json();
  assert.match(err.error, /name/);

  const lista = await get(base, '/projects');
  assert.equal(lista.status, 200);
  assert.ok((await lista.json()).length >= 1);

  const detalhe = await get(base, `/projects/${project.id}`);
  assert.equal(detalhe.status, 200);
  assert.equal((await detalhe.json()).stories.length, 0);

  const fantasma = await get(base, '/projects/nao-existe');
  assert.equal(fantasma.status, 404);
  assert.ok((await fantasma.json()).error);
});

// ---------- Stories ----------

test('POST /projects/:id/stories cria com índice; projeto inexistente → 404; sem título → 400', async () => {
  const { project } = await makeFixture(base);

  const res = await post(base, `/projects/${project.id}/stories`, {
    title: 'H2',
    synopsis: 'continuação',
  });
  assert.equal(res.status, 201);
  const story = await res.json();
  assert.equal(story.index, 2);

  const fantasma = await post(base, '/projects/nao-existe/stories', { title: 'X' });
  assert.equal(fantasma.status, 404);

  const semTitulo = await post(base, `/projects/${project.id}/stories`, {});
  assert.equal(semTitulo.status, 400);

  const detalhe = await get(base, `/stories/${story.id}`);
  assert.equal(detalhe.status, 200);
  const corpo = await detalhe.json();
  assert.equal(corpo.project.id, project.id);
});

// ---------- Characters ----------

test('POST /projects/:id/characters; base-image regista assetKey; GET detalha', async () => {
  const { project, character } = await makeFixture(base);

  const res = await post(base, `/characters/${character.id}/base-image`, {
    assetKey: 'api-test/ana-v1.png',
    contentType: 'image/png',
    sizeBytes: 2048,
    metadata: { width: 512, height: 512 },
  });
  assert.equal(res.status, 201);
  const asset = await res.json();
  assert.equal(asset.kind, 'CHARACTER_BASE');
  assert.equal(asset.assetKey, 'api-test/ana-v1.png');

  const detalhe = await get(base, `/characters/${character.id}`);
  assert.equal(detalhe.status, 200);
  const corpo = await detalhe.json();
  assert.equal(corpo.baseImage.assetKey, 'api-test/ana-v1.png');

  const semChave = await post(base, `/characters/${character.id}/base-image`, {
    contentType: 'image/png',
  });
  assert.equal(semChave.status, 400);
});

test('POST /stories/:id/characters associa (idempotente); GET lista; DELETE remove associação', async () => {
  const { project, story, character } = await makeFixture(base);

  // Nova personagem para associar.
  const berta = await (
    await post(base, `/projects/${project.id}/characters`, { name: 'Berta' })
  ).json();

  const assoc = await post(base, `/stories/${story.id}/characters`, {
    characterId: berta.id,
  });
  assert.equal(assoc.status, 200);
  const deNovo = await post(base, `/stories/${story.id}/characters`, {
    characterId: berta.id,
  });
  assert.equal(deNovo.status, 200); // idempotente

  const lista = await get(base, `/stories/${story.id}/characters`);
  const nomes = (await lista.json()).map((u) => u.character.name);
  assert.deepEqual(nomes.sort(), ['Ana', 'Berta']);

  // Associação entre Projects diferentes → 409.
  const outro = await (
    await post(base, '/projects', { name: 'Outro' })
  ).json();
  const estranho = await (
    await post(base, `/projects/${outro.id}/characters`, { name: 'Estranho' })
  ).json();
  const cross = await post(base, `/stories/${story.id}/characters`, {
    characterId: estranho.id,
  });
  assert.equal(cross.status, 409);

  // Remoção da associação.
  const del1 = await del(base, `/stories/${story.id}/characters/${berta.id}`);
  assert.equal(del1.status, 204);
  const del2 = await del(base, `/stories/${story.id}/characters/${berta.id}`);
  assert.equal(del2.status, 404);

  // Personagem continua a existir (nunca se apaga fisicamente).
  const bertaViva = await get(base, `/characters/${berta.id}`);
  assert.equal(bertaViva.status, 200);
});

// ---------- Scenes ----------

test('POST /stories/:id/scenes cria com índice; GET lista pela ordem; história inexistente → 404', async () => {
  const { story } = await makeFixture(base);

  const c2 = await post(base, `/stories/${story.id}/scenes`, { title: 'Cena 2' });
  assert.equal(c2.status, 201);
  const scene2 = await c2.json();
  assert.equal(scene2.index, 2);

  const fantasma = await post(base, '/stories/nao-existe/scenes', { title: 'X' });
  assert.equal(fantasma.status, 404);

  const lista = await get(base, `/stories/${story.id}/scenes`);
  const indices = (await lista.json()).map((s) => s.index);
  assert.deepEqual(indices, [1, 2]);
});

// ---------- Clips ----------

test('POST /scenes/:id/clips cria com prompt; GET /scenes/:id/clips devolve ORDEM NARRATIVA', async () => {
  const { story, scene, clip } = await makeFixture(base);

  const c2 = await post(base, `/scenes/${scene.id}/clips`, { prompt: 'plano 2' });
  assert.equal(c2.status, 201);
  const clip2 = await c2.json();
  assert.deepEqual([clip2.number, clip2.narrativePosition], [2, 2]);

  const fantasma = await post(base, '/scenes/nao-existe/clips', { prompt: 'x' });
  assert.equal(fantasma.status, 404);

  const semPrompt = await post(base, `/scenes/${scene.id}/clips`, {});
  assert.equal(semPrompt.status, 400);

  const lista = await get(base, `/scenes/${scene.id}/clips`);
  const ids = (await lista.json()).map((c) => c.id);
  assert.deepEqual(ids, [clip.id, clip2.id]);
});

test('anexação de personagens ao clip: explícita, idempotente, validada; remoção', async () => {
  const { project, story, scene, character } = await makeFixture(base);

  const berta = await (
    await post(base, `/projects/${project.id}/characters`, { name: 'Berta' })
  ).json();
  await post(base, `/stories/${story.id}/characters`, { characterId: berta.id });

  const outroClip = await (
    await post(base, `/scenes/${scene.id}/clips`, { prompt: 'outro' })
  ).json();

  // Anexação aceita (mesma story, mesmo project).
  const ok = await post(base, `/clips/${outroClip.id}/characters/${berta.id}`);
  assert.equal(ok.status, 200);
  const repetida = await post(
    base,
    `/clips/${outroClip.id}/characters/${berta.id}`,
  );
  assert.equal(repetida.status, 200); // idempotente

  const lista = await get(base, `/clips/${outroClip.id}/characters`);
  assert.equal((await lista.json()).length, 1);

  // Personagem de outro Project → 409.
  const outroProjecto = await (
    await post(base, '/projects', { name: 'Outro API' })
  ).json();
  const estranho = await (
    await post(base, `/projects/${outroProjecto.id}/characters`, { name: 'X' })
  ).json();
  const cross = await post(
    base,
    `/clips/${outroClip.id}/characters/${estranho.id}`,
  );
  assert.equal(cross.status, 409);

  // Personagem do mesmo Project mas SEM associação à Story → 409.
  const solto = await (
    await post(base, `/projects/${project.id}/characters`, { name: 'Solto' })
  ).json();
  const semStory = await post(
    base,
    `/clips/${outroClip.id}/characters/${solto.id}`,
  );
  assert.equal(semStory.status, 409);

  // Remoção da aparição.
  const del1 = await del(base, `/clips/${outroClip.id}/characters/${berta.id}`);
  assert.equal(del1.status, 204);
  const del2 = await del(base, `/clips/${outroClip.id}/characters/${berta.id}`);
  assert.equal(del2.status, 404);
});

test('GET /clips/:id/references: imagens-base dos anexados + predecessor sem frame → null', async () => {
  const { story, scene, character, clip } = await makeFixture(base);

  // Regista a imagem-base e cria um segundo clip (predecessor do terceiro).
  await post(base, `/characters/${character.id}/base-image`, {
    assetKey: 'api-test/refs-ana.png',
  });
  const clip2 = await (
    await post(base, `/scenes/${scene.id}/clips`, { prompt: 'plano 2' })
  ).json();
  await post(base, `/clips/${clip2.id}/characters/${character.id}`);
  const cena2 = await (
    await post(base, `/stories/${story.id}/scenes`, { title: 'Cena 2' })
  ).json();
  const clip3 = await (
    await post(base, `/scenes/${cena2.id}/clips`, { prompt: 'plano cena 2' })
  ).json();

  const refs1 = await (await get(base, `/clips/${clip.id}/references`)).json();
  assert.equal(refs1.characters.length, 1);
  assert.equal(refs1.characters[0].asset.assetKey, 'api-test/refs-ana.png');
  assert.equal(refs1.previousApprovedFrame, null); // primeiro clip

  const refs3 = await (await get(base, `/clips/${clip3.id}/references`)).json();
  // Predecessor imediato (clip2) não tem frame aprovado → null (nunca inventar).
  assert.equal(refs3.previousApprovedFrame, null);

  const fantasma = await get(base, '/clips/nao-existe/references');
  assert.equal(fantasma.status, 404);
});

test('GET /clips/:id inclui tentativas pela ordem; 404 em fantasma', async () => {
  const { clip } = await makeFixture(base);
  const res = await get(base, `/clips/${clip.id}`);
  assert.equal(res.status, 200);
  const corpo = await res.json();
  assert.equal(corpo.prompt, 'plano de abertura');
  assert.deepEqual(corpo.attempts, []);

  const fantasma = await get(base, '/clips/nao-existe');
  assert.equal(fantasma.status, 404);
});
