#!/usr/bin/env node
// Reads the story aloud, one sentence at a time, and writes voice/scene-XX.wav plus voice.json with exact timings.
//   node scripts/story-voice.mjs <id> [--engine kokoro|system] [--speed 0.92]
// kokoro (default when installed): a natural open-source voice that runs on this computer.
// system: the voice built into Windows, macOS or Linux (espeak-ng). Lower quality, no download.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from '../lib/paths.mjs';
import { stories, loadStory, sentences, VOICES } from '../lib/stories.mjs';
import { runFfmpeg, ffprobeBin } from '../lib/ff.mjs';
import { storyPython, runPython } from '../lib/py.mjs';

const argv = process.argv.slice(2);
const id = argv[0];
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i > 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
if (!id) {
  console.error('Usage: node scripts/story-voice.mjs <id> [--engine kokoro|system] [--speed 0.92]');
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
const voice = story.voice || settings.voice || VOICES[0].id;
const speed = Number(opt('speed', story.speed || 0.92));
const engine = opt('engine', storyPython() ? 'kokoro' : 'system');
const GAP = 0.35; // seconds of quiet between sentences

// Say the name the way the family says it.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sayName = (text) => {
  const p = (settings.pronunciation || '').trim();
  if (!p) return text;
  let out = text;
  for (const n of String(settings.childName || '').split(/\s+/).filter(Boolean).slice(0, 1)) {
    out = out.replace(new RegExp(`\\b${escapeRe(n)}\\b`, 'g'), p);
  }
  return out;
};

const vdir = path.join(dir, 'voice');
fs.rmSync(vdir, { recursive: true, force: true });
fs.mkdirSync(vdir, { recursive: true });

const plan = story.scenes.map((s) => ({
  id: s.id,
  lines: sentences(s.narration).map((text, i) => ({
    text,
    say: sayName(text),
    file: path.join(vdir, `l-${String(s.id).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}.wav`),
  })),
}));
const all = plan.flatMap((p) => p.lines);

try {
  stories.setStatus(id, 'working', 'Recording the narrator', 20);
  if (engine === 'kokoro') {
    const file = path.join(dir, 'voice-job.json');
    fs.writeFileSync(file, JSON.stringify({ voice, speed, lines: all.map(({ say, file }) => ({ say, file })) }, null, 2));
    await runPython([path.join(ROOT, 'scripts', 'story_voice.py'), file], {
      onLine: (l) => {
        const m = /^PROGRESS (\d+) (\d+)/.exec(l);
        if (m) stories.setStatus(id, 'working', `Recording the narrator (${m[1]} of ${m[2]} lines)`, 20 + Math.round((m[1] / m[2]) * 8));
      },
    });
  } else {
    systemVoice(all, VOICES.find((v) => v.id === voice)?.lang || 'en-US');
  }

  // Join each scene's sentences with a short pause and note when each sentence starts.
  const out = { voice, engine, scenes: [] };
  for (const p of plan) {
    let t = 0;
    const lines = [];
    const parts = [];
    for (const l of p.lines) {
      const d = duration(l.file);
      lines.push({ text: l.text, start: round(t), end: round(t + d) });
      parts.push(l.file);
      t += d + GAP;
    }
    const sceneFile = `scene-${String(p.id).padStart(2, '0')}.wav`;
    const total = Math.max(0, t - GAP);
    if (parts.length) await joinWavs(parts, path.join(vdir, sceneFile));
    out.scenes.push({ id: p.id, file: parts.length ? `voice/${sceneFile}` : null, duration: round(total), lines });
  }
  for (const l of all) fs.rmSync(l.file, { force: true });
  fs.writeFileSync(path.join(dir, 'voice.json'), JSON.stringify(out, null, 2));
  const spoken = out.scenes.reduce((n, s) => n + s.duration, 0);
  const estimate = spoken + out.scenes.length * 1.9 + 12.6;
  console.log(`Narration: ${out.scenes.length} scenes, ${Math.round(spoken)} s of speech. The movie will run about ${(estimate / 60).toFixed(1)} min.`);
  for (const s of out.scenes) console.log(`  scene ${s.id}: ${s.duration.toFixed(1)} s`);
} catch (err) {
  stories.setStatus(id, 'error', err.message.split('\n')[0]);
  console.error(err.message);
  process.exit(1);
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

function duration(file) {
  const r = spawnSync(ffprobeBin(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  const d = Number(r.stdout);
  if (!d) throw new Error(`Could not read ${file}`);
  return d;
}

async function joinWavs(files, out) {
  const list = files.map((f, i) => `[${i}]aresample=24000,aformat=sample_fmts=fltp:channel_layouts=mono,apad=pad_dur=${i < files.length - 1 ? GAP : 0}[a${i}]`);
  const join = files.map((_, i) => `[a${i}]`).join('') + `concat=n=${files.length}:v=0:a=1[out]`;
  await runFfmpeg([...files.flatMap((f) => ['-i', f]), '-filter_complex', [...list, join].join(';'), '-map', '[out]', '-ar', '24000', '-ac', '1', out]);
}

function systemVoice(lines, lang) {
  const win = process.platform === 'win32';
  const mac = process.platform === 'darwin';
  if (win) {
    const script = [
      'Add-Type -AssemblyName System.Speech',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      '$s.Rate = -1',
      ...lines.flatMap((l) => [
        `$s.SetOutputToWaveFile('${l.file.replace(/'/g, "''")}')`,
        `$s.Speak('${l.say.replace(/'/g, "''")}')`,
      ]),
      '$s.Dispose()',
    ].join('\n');
    const ps = path.join(dir, 'voice-job.ps1');
    fs.writeFileSync(ps, '\uFEFF' + script, 'utf8');
    const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('Windows speech failed');
    return;
  }
  for (const [i, l] of lines.entries()) {
    const r = mac
      ? spawnSync('say', ['-r', '165', '-o', l.file, '--data-format=LEI16@24000', l.say])
      : spawnSync('espeak-ng', ['-v', lang.toLowerCase(), '-s', '150', '-w', l.file, l.say]);
    if (r.error || r.status !== 0) {
      throw new Error(mac ? 'macOS "say" failed' : 'No voice engine found. Run: node scripts/setup.mjs --install-story (or install espeak-ng)');
    }
    stories.setStatus(id, 'working', `Recording the narrator (${i + 1} of ${lines.length} lines)`, 20 + Math.round(((i + 1) / lines.length) * 8));
  }
}
