#!/usr/bin/env node
// Draws the scenes of a story movie.
//   node scripts/story-images.mjs <id> [--scenes 3,7] [--missing] [--variants 2] [--seed 2] [--quality fast|best]
//                                     [--face 0.6] [--engine sdxl|draft] [--model auto|sdxl|light] [--face-only]
// --model light uses the smaller DreamShaper 8 engine (chosen by itself on Intel Macs).
// --face-only saves face.png (the crop the face model sees) and stops, so it can be checked first.
// sdxl (default): Stable Diffusion XL with the child's face, on this computer. Needs: node scripts/setup.mjs --install-story
// draft: plain placeholder cards, made in seconds, to check timing and layout before the real pictures.
import fs from 'node:fs';
import path from 'node:path';
import { FONTS_DIR } from '../lib/paths.mjs';
import { stories, loadStory, loadAdventures, STORY_FORMATS, sceneImage } from '../lib/stories.mjs';
import { runFfmpeg } from '../lib/ff.mjs';
import { storyPython, runPython } from '../lib/py.mjs';
import { ROOT } from '../lib/paths.mjs';

const argv = process.argv.slice(2);
const id = argv[0];
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i > 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
if (!id) {
  console.error('Usage: node scripts/story-images.mjs <id> [--scenes 3,7] [--missing] [--variants 2] [--seed 2] [--quality fast|best] [--engine sdxl|draft]');
  process.exit(1);
}

const dir = stories.dirOf(id);
const job = stories.read(id);
const story = loadStory(id);
if (!story?.scenes?.length) {
  console.error(`Write ${path.join(dir, 'story.json')} first.`);
  process.exit(1);
}
const settings = job.settings || {};
const adventure = loadAdventures().find((a) => a.id === settings.adventureId) || loadAdventures()[0];
const [width, height] = (STORY_FORMATS[settings.format] || STORY_FORMATS['16x9']).gen;
const style = story.style || adventure.art;
const hero = story.hero || 'a happy child';

let scenes = story.scenes;
const only = opt('scenes');
if (only) {
  const want = new Set(only.split(',').map(Number));
  scenes = scenes.filter((s) => want.has(Number(s.id)));
}
if (argv.includes('--missing')) scenes = scenes.filter((s) => !sceneImage(dir, s));
if (!scenes.length) {
  console.log('No scenes to draw.');
  process.exit(0);
}

const prompt = (s) => `${String(s.prompt).replaceAll('{hero}', hero)}, ${style}`;
const variants = Number(opt('variants', settings.variants || 1));
const engine = opt('engine', storyPython() ? 'sdxl' : 'none');
const total = scenes.length * (engine === 'draft' ? 1 : variants);
const progress = (done) => 30 + Math.round((done / total) * 45);

try {
  if (engine === 'none') throw new Error('The picture engine is not installed. Run: node scripts/setup.mjs --install-story (or use --engine draft for placeholder cards).');
  stories.setStatus(id, 'working', `Drawing scene 1 of ${total}`, progress(0));
  fs.mkdirSync(path.join(dir, 'images'), { recursive: true });

  if (engine === 'draft') {
    let done = 0;
    for (const s of scenes) {
      await drawDraft(s);
      done++;
      stories.setStatus(id, 'working', `Drawing scene ${done} of ${total}`, progress(done));
    }
  } else {
    const input = {
      dir,
      photo: path.join(dir, job.photo),
      scenes: scenes.map((s) => ({ id: s.id, prompt: prompt(s), hero: s.hero !== false })),
      variants,
      seed: Number(opt('seed', 1)),
      width,
      height,
      quality: opt('quality', 'fast'),
      faceScale: Number(opt('face', story.faceScale ?? 0.6)),
      negative: story.negative,
      faceBox: story.faceBox,
      model: opt('model', story.model || 'auto'),
    };
    const file = path.join(dir, 'images-job.json');
    fs.writeFileSync(file, JSON.stringify(input, null, 2));
    if (argv.includes('--face-only')) {
      await runPython([path.join(ROOT, 'scripts', 'story_images.py'), file, '--face-only']);
      console.log(`Saved ${path.join(dir, 'face.png')}`);
      process.exit(0);
    }
    stories.setStatus(id, 'working', 'Loading the picture engine', progress(0));
    await runPython([path.join(ROOT, 'scripts', 'story_images.py'), file], {
      onLine: (l) => {
        const m = /^PROGRESS (\d+) (\d+)/.exec(l);
        if (m) stories.setStatus(id, 'working', `Drawing scene ${Math.min(+m[1] + 1, +m[2])} of ${m[2]}`, progress(+m[1]));
        if (l.startsWith('FACE missing')) stories.update(id, { faceWarning: 'No clear face was found in the photo. A closer, front-facing photo gives a better likeness.' });
      },
    });
  }
  console.log(`Drew ${total} picture(s) in ${path.join(dir, 'images')}`);
} catch (err) {
  stories.setStatus(id, 'error', err.message.split('\n')[0]);
  console.error(err.message);
  process.exit(1);
}

async function drawDraft(s) {
  const [c1, c2] = adventure.colors;
  const name = `scene-${String(s.id).padStart(2, '0')}-a.png`;
  const ass = path.join(dir, 'images', `draft-${s.id}.ass`);
  const words = String(s.prompt).replaceAll('{hero}', settings.childName || 'the hero').split(/\s+/).slice(0, 28).join(' ');
  const fs1 = Math.round(height * 0.07);
  fs.writeFileSync(
    ass,
    `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\n\n[V4+ Styles]\n` +
      `Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
      `Style: A,Poppins,${fs1},&H00FFFFFF,&H00FFFFFF,&H50000000,&H00000000,1,0,0,0,100,100,0,0,1,3,0,5,60,60,0,1\n` +
      `Style: B,Poppins,${Math.round(fs1 * 0.42)},&H00FFFFFF,&H00FFFFFF,&H50000000,&H00000000,1,0,0,0,100,100,0,0,1,2,0,5,${Math.round(width * 0.1)},${Math.round(width * 0.1)},0,1\n\n` +
      `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n` +
      `Dialogue: 0,0:00:00.00,0:00:05.00,A,,0,0,0,,{\\pos(${width / 2},${height * 0.3})}Scene ${s.id}\n` +
      `Dialogue: 0,0:00:00.00,0:00:05.00,B,,0,0,0,,{\\pos(${width / 2},${height * 0.62})}${words.replace(/[{}\\]/g, '')}\n`,
  );
  const hex = (c) => '0x' + c.replace('#', '');
  await runFfmpeg(
    [
      '-f', 'lavfi', '-i', `color=c=${hex(c1)}:s=${width}x${height}`,
      '-f', 'lavfi', '-i', `color=c=${hex(c2)}:s=${width}x${height}`,
      '-filter_complex',
      `[1]format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*(X+Y)/(W+H)'[g];[0][g]overlay,subtitles=${path.basename(ass)}:fontsdir=${path.relative(path.join(dir, 'images'), FONTS_DIR).replaceAll('\\', '/')}`,
      '-frames:v', '1', name,
    ],
    { cwd: path.join(dir, 'images') },
  );
  fs.rmSync(ass);
}
