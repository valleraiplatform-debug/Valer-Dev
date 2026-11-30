export { prisma } from './client.js';

// Hierarquia de produção: Project → Story → Characters / Scenes → Clips.
export { createProject, getProject, listProjects } from './projects.js';
export {
  createStory,
  getStory,
  listStories,
  addCharacterToStory,
  removeCharacterFromStory,
  listStoryCharacters,
} from './stories.js';
export {
  createCharacter,
  getCharacter,
  listCharacters,
  registerCharacterBaseImage,
} from './characters.js';
export { createScene, getScene, listScenes } from './scenes.js';
export {
  createClip,
  getClip,
  listClipsByScene,
  listClipsInNarrativeOrder,
  nextClipNumber,
  attachCharacterToClip,
  detachCharacterFromClip,
  listClipCharacters,
} from './clips.js';

// Ciclo de vida da geração.
export {
  transitionClipStatus,
  queueClipForGeneration,
  clipGenerationJobId,
  type QueuedClip,
} from './clipLifecycle.js';
export {
  startClipAttempt,
  finishClipAttempt,
  getClipAttemptByJobId,
  listClipAttempts,
} from './attempts.js';

// Assets no storage (assetKeys + metadados; ficheiros nunca na DB).
export {
  registerClipAsset,
  retireAsset,
  listCharacterBaseImages,
  listClipAssets,
  type ClipAssetKind,
} from './assets.js';

// Referências visuais dos clips (regra de imagens-base).
export {
  resolveClipReferenceSet,
  toAttemptReferenceInputs,
  recordAttemptReferences,
  type ClipReferenceSet,
  type AttemptReferenceInput,
} from './clipReferences.js';

// Tipos/valores do cliente Prisma gerado.
export {
  ClipStatus,
  ClipAttemptTrigger,
  AssetKind,
  AssetReferenceType,
  OutboxStatus,
  Prisma,
} from '@prisma/client';
export type {
  Project,
  Story,
  StoryCharacter,
  Character,
  Scene,
  Clip,
  ClipCharacter,
  ClipAttempt,
  ClipAttemptReference,
  Asset,
  GenerationOutbox,
} from '@prisma/client';
