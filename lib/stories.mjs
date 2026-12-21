import fs from 'node:fs';
import path from 'node:path';
import { STORIES_DIR, ADVENTURES_FILE } from './paths.mjs';
import { makeStore } from './store.mjs';

export const stories = makeStore(STORIES_DIR);
export const loadAdventures = () => JSON.parse(fs.readFileSync(ADVENTURES_FILE, 'utf8'));

export const readJson = (file, fallback) =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : fallback;

export const STORY_FORMATS = {
  '16x9': { label: 'TV and laptop (16:9)', w: 1920, h: 1080, gen: [1344, 768] },
  '9x16': { label: 'Phone (9:16)', w: 1080, h: 1920, gen: [768, 1344] },
};

// Narrator voices. Kokoro ids. The first letter picks the language: a = US English, b = UK English,
// e = Spanish, f = French, i = Italian, p = Brazilian Portuguese.
export const VOICES = [
  { id: 'af_heart', label: 'Warm storyteller (US, female)', lang: 'en-US' },
  { id: 'am_michael', label: 'Gentle storyteller (US, male)', lang: 'en-US' },
  { id: 'bf_emma', label: 'Bedtime voice (UK, female)', lang: 'en-GB' },
  { id: 'bm_george', label: 'Grandad voice (UK, male)', lang: 'en-GB' },
  { id: 'ef_dora', label: 'Spanish (female)', lang: 'es' },
  { id: 'ff_siwis', label: 'French (female)', lang: 'fr' },
  { id: 'if_sara', label: 'Italian (female)', lang: 'it' },
  { id: 'pf_dora', label: 'Portuguese (female)', lang: 'pt' },
];

// Words of narration per minute for a calm children's story, used to size the story.
export const LENGTHS = { 3: { scenes: 16, words: 380 }, 4: { scenes: 21, words: 500 }, 5: { scenes: 26, words: 630 } };

export const storyFile = (id) => path.join(stories.dirOf(id), 'story.json');
export const loadStory = (id) => readJson(storyFile(id), null);

// Splits narration into sentences for the voice and the captions.
export function sentences(text) {
  return String(text)
    .replace(/\s+/g, ' ')
    .trim()
    .match(/[^.!?…]+(?:[.!?…]+["'”’)]*|$)/g)
    ?.map((s) => s.trim())
    .filter(Boolean) ?? [];
}

// The image a scene uses: the one Claude picked, or the first variant on disk.
export function sceneImage(dir, scene) {
  if (scene.image && fs.existsSync(path.join(dir, 'images', scene.image))) return scene.image;
  const prefix = `scene-${String(scene.id).padStart(2, '0')}-`;
  const found = fs.existsSync(path.join(dir, 'images'))
    ? fs.readdirSync(path.join(dir, 'images')).filter((f) => f.startsWith(prefix) && f.endsWith('.png')).sort()
    : [];
  return found[0] || null;
}
