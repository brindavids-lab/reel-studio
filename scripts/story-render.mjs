#!/usr/bin/env node
// Builds the finished story movie from story.json, voice.json and the scene pictures.
//   node scripts/story-render.mjs <id>
// Writes stories/<id>/output/movie-r<revision>.mp4 and sets the story to done.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { FONTS_DIR } from '../lib/paths.mjs';
import { stories, loadStory, loadAdventures, readJson, STORY_FORMATS, sceneImage } from '../lib/stories.mjs';
import { runFfmpeg, hasFilter } from '../lib/ff.mjs';
import { loadFonts } from '../lib/config.mjs';
import { makeMusic, customMusic } from '../lib/music.mjs';

const id = process.argv[2];
if (!id) {
  console.error('Usage: node scripts/story-render.mjs <id>');
  process.exit(1);
}

const FPS = 30;
const FADE = 0.8; // crossfade between pictures
const LEAD = 1.0; // quiet before the narrator starts a scene
const TAIL = 0.9; // quiet after the narrator ends a scene
const TITLE = 6;
const END = 8;
const SCALE = 3; // pictures are enlarged this much before the camera moves, so the motion stays smooth

const dir = stories.dirOf(id);
const job = stories.read(id);
const settings = job.settings || {};
const rel = (f) => path.relative(dir, f).replaceAll('\\', '/');

try {
  const story = loadStory(id);
  if (!story?.scenes?.length) throw new Error('story.json is missing. Write the story first.');
  const voice = readJson(path.join(dir, 'voice.json'), null);
  if (!voice) throw new Error('voice.json is missing. Run: node scripts/story-voice.mjs ' + id);
  if (!hasFilter('subtitles')) throw new Error('This ffmpeg build has no "subtitles" filter (libass). Install a full ffmpeg build.');

  const adventure = loadAdventures().find((a) => a.id === settings.adventureId) || loadAdventures()[0];
  const fmt = STORY_FORMATS[settings.format] || STORY_FORMATS['16x9'];
  const { w: W, h: H } = fmt;
  const fonts = Object.fromEntries(loadFonts().map((f) => [f.id, f]));
  const titleFont = fonts[story.titleFont || adventure.titleFont] || fonts['poppins-black'];
  const captionFont = fonts[adventure.captionFont] || fonts['poppins-bold'];

  // 1. The timeline: title card, one segment per scene, end card.
  const missing = story.scenes.filter((s) => !sceneImage(dir, s)).map((s) => s.id);
  if (missing.length) throw new Error(`No picture yet for scene ${missing.join(', ')}. Run: node scripts/story-images.mjs ${id} --missing`);
  const voiceById = Object.fromEntries(voice.scenes.map((s) => [String(s.id), s]));
  const img = (s) => path.join(dir, 'images', sceneImage(dir, s));
  const coverScene = story.scenes.find((s) => s.id === story.cover) || story.scenes[0];
  const endScene = story.scenes.find((s) => s.id === story.endScene) || story.scenes[story.scenes.length - 1];
  const motions = ['in', 'right', 'out', 'left', 'in', 'up', 'out', 'down'];

  const segs = [{ kind: 'title', image: img(coverScene), dur: TITLE, motion: 'in' }];
  story.scenes.forEach((s, i) => {
    const v = voiceById[String(s.id)];
    if (!v) throw new Error(`Scene ${s.id} has no narration in voice.json. Run story-voice.mjs again after changing the story.`);
    const pause = Number(s.pause ?? 0);
    segs.push({ kind: 'scene', scene: s, voice: v, image: img(s), dur: Math.max(4, LEAD + v.duration + TAIL + pause + FADE), motion: s.motion || motions[i % motions.length] });
  });
  segs.push({ kind: 'end', image: img(endScene), dur: END, motion: 'out' });
  let t = 0;
  for (const [i, s] of segs.entries()) {
    s.start = t;
    t += i < segs.length - 1 ? s.dur - FADE : s.dur;
  }
  const total = t;
  console.log(`Movie length: ${(total / 60).toFixed(2)} min (${segs.length - 2} scenes)`);

  // 2. Camera moves on each picture.
  const out = path.join(dir, 'clips');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  let made = 0;
  stories.setStatus(id, 'working', 'Bringing the pictures to life', 76);
  await pool(segs.map((s, i) => async () => {
    s.clip = path.join(out, `seg-${String(i).padStart(2, '0')}.mp4`);
    await renderClip(s, W, H);
    made++;
    stories.setStatus(id, 'working', `Bringing the pictures to life (${made} of ${segs.length})`, 76 + Math.round((made / segs.length) * 12));
  }), Math.max(1, Math.min(3, Math.floor(os.cpus().length / 4))));

  // 3. Narration on the timeline.
  stories.setStatus(id, 'working', 'Mixing the narrator and music', 89);
  const narration = path.join(dir, 'narration.wav');
  const voiceSegs = segs.filter((s) => s.kind === 'scene' && s.voice.file);
  const parts = segs.map((s, i) => {
    const len = (i < segs.length - 1 ? s.dur - FADE : s.dur).toFixed(3);
    if (s.kind === 'scene' && s.voice.file) {
      const k = voiceSegs.indexOf(s);
      return `[${k}]aresample=44100,pan=stereo|c0=c0|c1=c0,adelay=${Math.round(LEAD * 1000)}:all=1,apad,atrim=0:${len}[n${i}]`;
    }
    return `anullsrc=r=44100:cl=stereo,atrim=0:${len}[n${i}]`;
  });
  await runFfmpeg([
    ...voiceSegs.flatMap((s) => ['-i', path.join(dir, s.voice.file)]),
    '-filter_complex', [...parts, segs.map((_, i) => `[n${i}]`).join('') + `concat=n=${segs.length}:v=0:a=1[out]`].join(';'),
    '-map', '[out]', narration,
  ]);

  // 4. Music bed: the family's own track if there is one, otherwise a soft generated one.
  let music = customMusic(dir, adventure.id);
  if (!music) music = await makeMusic(adventure.music, total, path.join(dir, 'music-bed.wav'));

  // 5. Titles and captions.
  const assFile = path.join(dir, 'story.ass');
  fs.writeFileSync(assFile, buildAss({ story, settings, adventure, segs, W, H, titleFont, captionFont, total }));

  // 6. Put it all together.
  const outDir = path.join(dir, 'output');
  fs.mkdirSync(outDir, { recursive: true });
  const name = `movie-r${job.revision || 1}.mp4`;
  const n = segs.length;
  const chain = [];
  let prev = '[0:v]';
  for (let i = 1; i < n; i++) {
    const label = i === n - 1 ? '[vx]' : `[x${i}]`;
    chain.push(`${prev}[${i}:v]xfade=transition=fade:duration=${FADE}:offset=${segs[i].start.toFixed(3)}${label}`);
    prev = label;
  }
  const musicIn = ['-stream_loop', '-1', '-i', music];
  const filter = [
    ...chain,
    `[vx]subtitles=${rel(assFile)}:fontsdir=${rel(FONTS_DIR)},format=yuv420p[v]`,
    `[${n}:a]asplit=2[nk][nm]`,
    `[${n + 1}:a]atrim=0:${total.toFixed(3)},volume=${music.endsWith('music-bed.wav') ? 0.9 : 0.25},afade=t=out:st=${Math.max(0, total - 4).toFixed(2)}:d=4[mu]`,
    `[mu][nk]sidechaincompress=threshold=0.02:ratio=5:attack=40:release=700[duck]`,
    `[duck][nm]amix=inputs=2:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100[a]`,
  ].join(';');
  await runFfmpeg(
    [
      ...segs.flatMap((s) => ['-i', rel(s.clip)]),
      '-i', rel(narration),
      ...musicIn,
      '-filter_complex', filter,
      '-map', '[v]', '-map', '[a]',
      '-t', total.toFixed(3),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-r', String(FPS),
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart',
      `output/${name}`,
    ],
    {
      cwd: dir,
      duration: total,
      onProgress: (p) => stories.setStatus(id, 'working', `Finishing the movie (${Math.round(p * 100)}%)`, 90 + Math.round(p * 9)),
    },
  );
  fs.rmSync(out, { recursive: true, force: true });
  stories.update(id, { output: `output/${name}`, status: 'done', message: 'Your movie is ready', progress: 100, duration: Math.round(total) });
  console.log(`Done: ${path.join(dir, 'output', name)} (${(total / 60).toFixed(2)} min)`);
} catch (err) {
  stories.setStatus(id, 'error', err.message.split('\n')[0]);
  console.error(err.message);
  process.exit(1);
}

async function pool(tasks, size) {
  const queue = [...tasks];
  await Promise.all(Array.from({ length: size }, async () => {
    while (queue.length) await queue.shift()();
  }));
}

async function renderClip(s, W, H) {
  const N = Math.round(s.dur * FPS);
  const p = `(0.5-0.5*cos(PI*on/${Math.max(1, N - 1)}))`; // eased 0..1
  const Z = 1.14;
  const centre = { x: 'iw/2-(iw/zoom/2)', y: 'ih/2-(ih/zoom/2)' };
  const moves = {
    in: { z: `1+${Z - 1}*${p}`, ...centre },
    out: { z: `${Z}-${Z - 1}*${p}`, ...centre },
    left: { z: `${Z}`, x: `(iw-iw/zoom)*(1-${p})`, y: centre.y },
    right: { z: `${Z}`, x: `(iw-iw/zoom)*${p}`, y: centre.y },
    up: { z: `${Z}`, x: centre.x, y: `(ih-ih/zoom)*(1-${p})` },
    down: { z: `${Z}`, x: centre.x, y: `(ih-ih/zoom)*${p}` },
    still: { z: '1.02', ...centre },
  };
  const m = moves[s.motion] || moves.in;
  const soften = s.kind === 'scene' ? '' : ',gblur=sigma=6,eq=brightness=-0.10:saturation=0.9';
  await runFfmpeg([
    '-i', s.image,
    '-vf',
    `scale=${W * SCALE}:${H * SCALE}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W * SCALE}:${H * SCALE},` +
      `zoompan=z='${m.z}':x='${m.x}':y='${m.y}':d=${N}:s=${W}x${H}:fps=${FPS}${soften},format=yuv420p`,
    '-frames:v', String(N),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15',
    s.clip,
  ]);
}

function assColor(hex, alpha = 0) {
  const h = String(hex).replace('#', '');
  return `&H${alpha.toString(16).padStart(2, '0').toUpperCase()}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
}
function ts(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`;
}
function clean(t) {
  return String(t).replace(/[{}\\]/g, '').replace(/\n/g, ' ');
}

function buildAss({ story, settings, adventure, segs, W, H, titleFont, captionFont }) {
  const short = Math.min(W, H);
  const tall = H > W;
  const accent = story.accent || adventure.colors[1];
  const capSize = Math.round(short * (tall ? 0.056 : 0.05));
  const capMarginV = Math.round(H * (tall ? 0.15 : 0.065));
  const side = Math.round(W * (tall ? 0.08 : 0.12));
  const bold = (f) => (f.bold ? -1 : 0);
  const styles = [
    `Style: Cap,${captionFont.family},${capSize},&H00FFFFFF,&H00FFFFFF,&H00301A10,&H96000000,${bold(captionFont)},0,0,0,100,100,0,0,1,${Math.max(2, Math.round(capSize * 0.09))},${Math.round(capSize * 0.06)},2,${side},${side},${capMarginV},1`,
    `Style: Kicker,${captionFont.family},${Math.round(short * (tall ? 0.05 : 0.042))},&H00FFFFFF,&H00FFFFFF,&H00301A10,&H96000000,${bold(captionFont)},0,0,0,100,100,1,0,1,3,2,5,${side},${side},0,1`,
    `Style: Title,${titleFont.family},${Math.round(short * (tall ? 0.115 : 0.12))},${assColor(accent)},&H00FFFFFF,&H00301A10,&H96000000,${bold(titleFont)},${titleFont.italic ? -1 : 0},0,0,100,100,1,0,1,${Math.round(short * 0.008)},${Math.round(short * 0.006)},5,${side},${side},0,1`,
    `Style: Small,${captionFont.family},${Math.round(short * (tall ? 0.045 : 0.036))},&H00FFFFFF,&H00FFFFFF,&H00301A10,&H96000000,${bold(captionFont)},0,0,0,100,100,0,0,1,3,2,5,${side},${side},0,1`,
  ];
  const ev = [];
  const add = (start, end, style, text, pos) => ev.push(`Dialogue: 0,${ts(start)},${ts(end)},${style},,0,0,0,,${pos ? `{\\pos(${Math.round(pos[0])},${Math.round(pos[1])})}` : ''}${text}`);
  const cx = W / 2;
  const name = (settings.childName || '').trim();
  const first = name.split(/\s+/)[0] || '';

  // Title card
  const title = segs[0];
  const tEnd = title.start + title.dur - FADE / 2;
  add(title.start + 0.4, tEnd, 'Kicker', `{\\fad(500,400)}${clean(story.kicker || (first ? `A story starring ${first}` : 'A story'))}`, [cx, H * (tall ? 0.36 : 0.3)]);
  add(title.start + 0.9, tEnd, 'Title', `{\\fad(600,400)\\q0}${clean(story.title || adventure.name)}`, [cx, H * 0.5]);

  // Captions, one sentence at a time, the child's name in the accent colour.
  if (settings.captions !== false) {
    const nameRe = first ? new RegExp(`\\b(${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'g') : null;
    for (const s of segs.filter((x) => x.kind === 'scene')) {
      const lines = s.voice.lines;
      lines.forEach((l, i) => {
        const a = s.start + LEAD + l.start;
        const nextStart = i < lines.length - 1 ? s.start + LEAD + lines[i + 1].start : Infinity;
        const b = Math.min(s.start + LEAD + l.end + 0.3, nextStart - 0.02);
        let text = clean(l.text);
        if (nameRe) text = text.replace(nameRe, `{\\c${assColor(accent)}}$1{\\c&H00FFFFFF&}`);
        add(a, b, 'Cap', text);
      });
    }
  }

  // End card
  const end = segs[segs.length - 1];
  const e0 = end.start + FADE;
  const e1 = end.start + end.dur;
  add(e0, e1, 'Title', `{\\fad(700,900)}${clean(story.theEnd || 'The End')}`, [cx, H * 0.38]);
  add(e0 + 0.8, e1, 'Small', `{\\fad(600,900)}${clean(story.starring || (name ? `Starring ${name} as the hero` : ''))}`, [cx, H * 0.54]);
  if (story.dedication) add(e0 + 1.6, e1, 'Small', `{\\fad(600,900)}${clean(story.dedication)}`, [cx, H * 0.62]);

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...ev,
    '',
  ].join('\n');
}
