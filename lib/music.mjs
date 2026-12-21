import fs from 'node:fs';
import path from 'node:path';
import { MUSIC_DIR } from './paths.mjs';
import { runFfmpeg } from './ff.mjs';

const AUDIO = ['.mp3', '.wav', '.m4a', '.ogg', '.flac'];

// A music file the family supplied: stories/<id>/music.*, then music/<adventureId>.*, then music/default.*
export function customMusic(storyDir, adventureId) {
  const tries = [
    ...AUDIO.map((e) => path.join(storyDir, 'music' + e)),
    ...AUDIO.map((e) => path.join(MUSIC_DIR, adventureId + e)),
    ...AUDIO.map((e) => path.join(MUSIC_DIR, 'default' + e)),
  ];
  return tries.find((f) => fs.existsSync(f)) || null;
}

const PROGRESSIONS = {
  major: [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]],
  lydian: [[0, 4, 7, 11], [2, 6, 9], [0, 4, 7, 14], [-3, 4, 7]],
};
const hz = (midi) => (440 * Math.pow(2, (midi - 69) / 12)).toFixed(3);

// Makes a soft, royalty-free music bed (a slow pad with a music-box arpeggio) so every movie has music.
export async function makeMusic({ root = 60, mode = 'major', bpm = 80 } = {}, seconds, out) {
  const tmp = path.join(path.dirname(out), 'music-tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const beat = 60 / bpm;
  const L = beat * 8;
  const step = beat / 2;
  const chords = PROGRESSIONS[mode] || PROGRESSIONS.major;
  const files = [];
  for (const [i, chord] of chords.entries()) {
    const pad = chord.map((n) => `sin(2*PI*${hz(root - 12 + n)}*t)`).join('+');
    const arpNotes = [...chord, chord[1] + 12].map((n) => hz(root + 12 + n));
    let f = arpNotes[arpNotes.length - 1];
    for (let k = arpNotes.length - 2; k >= 0; k--) f = `if(eq(mod(floor(t/${step}),${arpNotes.length}),${k}),${arpNotes[k]},${f})`;
    const m = `mod(t,${step})`;
    const arp = `0.07*sin(2*PI*(${f})*${m})*exp(-3.2*${m})*min(1,(${step}-${m})/0.03)`;
    const env = `min(1,t/1.2)*min(1,(${L}-t)/1.2)`;
    const expr = `0.055*(${pad})*${env}+${arp}`;
    const file = path.join(tmp, `c${i}.wav`);
    await runFfmpeg(['-f', 'lavfi', '-i', `aevalsrc=exprs='${expr}':s=44100:d=${L.toFixed(3)}`, file]);
    files.push(file);
  }
  const loop = path.join(tmp, 'loop.wav');
  await runFfmpeg([...files.flatMap((f) => ['-i', f]), '-filter_complex', `${files.map((_, i) => `[${i}]`).join('')}concat=n=${files.length}:v=0:a=1`, loop]);
  await runFfmpeg([
    '-stream_loop', '-1', '-i', loop,
    '-af', `atrim=0:${seconds.toFixed(2)},lowpass=f=3200,aecho=0.8:0.6:90|170:0.28|0.18,pan=stereo|c0=c0|c1=c0,afade=t=in:d=2,afade=t=out:st=${Math.max(0, seconds - 4).toFixed(2)}:d=4`,
    '-ar', '44100', out,
  ]);
  fs.rmSync(tmp, { recursive: true, force: true });
  return out;
}
