#!/usr/bin/env node
// Checks that everything Reel Studio needs is installed and prints the exact fix for anything missing.
//   node scripts/setup.mjs                       check only
//   node scripts/setup.mjs --install-transcriber warm up the speech-to-text engine (downloads ~1 GB once)
//   node scripts/setup.mjs --install-story       install the free picture and voice engines for Story Movie (~15 GB once)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, STORY_ENV } from '../lib/paths.mjs';
import { storyPython } from '../lib/py.mjs';
import { ffmpegBin, ffprobeBin, hasFilter } from '../lib/ff.mjs';

const win = process.platform === 'win32';
const mac = process.platform === 'darwin';
const ok = (m) => console.log(`  ok   ${m}`);
const bad = (m, fix) => {
  console.log(`  MISSING  ${m}`);
  if (fix) console.log(`           fix: ${fix}`);
  problems++;
};
let problems = 0;
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return r.error || r.status !== 0 ? null : (r.stdout || r.stderr).trim();
};

console.log('\nReel Studio setup check\n');

const major = Number(process.versions.node.split('.')[0]);
major >= 18 ? ok(`Node ${process.versions.node}`) : bad(`Node 18 or newer (found ${process.versions.node})`, 'install from https://nodejs.org');

const ffInstall = win ? 'winget install Gyan.FFmpeg   (then open a new terminal)' : mac ? 'brew install ffmpeg' : 'sudo apt install ffmpeg';
if (ffmpegBin() && ffprobeBin()) {
  ok(`ffmpeg and ffprobe (${run(ffmpegBin(), ['-version'])?.match(/^ffmpeg version \S+/)?.[0] ?? 'found'})`);
  hasFilter('subtitles') ? ok('ffmpeg has the subtitles filter (libass)') : bad('ffmpeg without libass, captions cannot be drawn', ffInstall + '  (use a "full" build)');
} else {
  bad('ffmpeg / ffprobe', ffInstall);
}

const uv = run('uv', ['--version']);
const py = ['python3', 'python', 'py'].map((c) => [c, run(c, ['--version'])]).find(([, v]) => v);
if (uv) ok(`uv ${uv.split(' ')[1]} (runs the transcriber with no manual Python setup)`);
else if (py) ok(`${py[1]} (you will need: pip install faster-whisper "av<17")`);
else bad('uv or Python 3.9+ for transcription', win ? 'winget install astral-sh.uv' : mac ? 'brew install uv' : 'curl -LsSf https://astral.sh/uv/install.sh | sh');

if (process.argv.includes('--install-transcriber')) {
  console.log('\nInstalling the transcriber (first run downloads packages)...');
  const cmd = uv
    ? ['uv', ['run', '--quiet', '--python', '3.12', '--with', 'faster-whisper', '--with', 'av<17', 'python', '-c', 'import faster_whisper; print("faster-whisper", faster_whisper.__version__)']]
    : py
      ? [py[0], ['-m', 'pip', 'install', '--user', 'faster-whisper', 'av<17']]
      : null;
  if (!cmd) bad('no way to install the transcriber yet');
  else if (spawnSync(cmd[0], cmd[1], { stdio: 'inherit' }).status === 0) ok('transcriber ready (speech models download on first use)');
  else bad('transcriber install failed');
}

// Story Movie engines
const gpu = run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
if (gpu) {
  const [name, mb] = gpu.split('\n')[0].split(',').map((x) => x.trim());
  const gb = Number(mb) / 1024;
  ok(`NVIDIA GPU: ${name}, ${gb.toFixed(1)} GB (${gb >= 11 ? 'fast' : gb >= 7 ? 'good, about 40 to 90 s per scene picture' : 'works, slow: several minutes per scene picture'})`);
} else if (mac && process.arch === 'arm64') ok('Apple GPU (Story Movie pictures run, slower than an NVIDIA card)');
else if (mac) console.log('  note Intel Mac: Story Movie uses the light picture engine on the CPU, about 2 minutes per picture.');
else console.log('  note No NVIDIA GPU found. Story Movie pictures run on the CPU: 1 to 3 minutes each, with 16 GB of RAM.');
storyPython() ? ok('Story Movie engines installed (.story-env)') : console.log('  note Story Movie engines not installed yet. Run: node scripts/setup.mjs --install-story');

if (process.argv.includes('--install-story')) installStory();

function installStory() {
  console.log('\nInstalling the Story Movie engines. The first run downloads about 15 GB, so give it time.\n');
  if (!uv) return bad('uv, needed to install the Story Movie engines', win ? 'winget install astral-sh.uv' : mac ? 'brew install uv' : 'curl -LsSf https://astral.sh/uv/install.sh | sh');
  const step = (label, cmd, args) => {
    console.log(`\n> ${label}`);
    const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT });
    if (r.status !== 0) {
      bad(`${label} failed`);
      return false;
    }
    return true;
  };
  if (!storyPython() && !step('Creating the Python environment', 'uv', ['venv', STORY_ENV, '--python', '3.11'])) return;
  const py = storyPython();
  const torch = gpu && !mac ? ['--index-url', 'https://download.pytorch.org/whl/cu128'] : [];
  // Intel Macs: PyTorch stopped at 2.2, so the libraries are held to versions that still work with it.
  const intelMac = mac && process.arch === 'x64';
  const torchPkgs = intelMac ? ['torch==2.2.2', 'torchvision==0.17.2', 'numpy<2'] : ['torch>=2.6,<2.10', 'torchvision<0.25'];
  if (!step('Installing PyTorch' + (torch.length ? ' with NVIDIA CUDA' : ''), 'uv', ['pip', 'install', '--python', py, ...torchPkgs, ...torch])) return;
  const constraints = path.join(STORY_ENV, 'constraints.txt');
  fs.writeFileSync(constraints, torchPkgs.join('\n') + '\n');
  const pkgs = intelMac
    ? ['diffusers==0.30.3', 'transformers>=4.44,<4.50', 'accelerate<1.0', 'safetensors', 'peft<0.14', 'huggingface_hub', 'opencv-python-headless<4.11', 'pillow', 'kokoro>=0.9.4', 'soundfile']
    : ['diffusers>=0.31', 'transformers>=4.44,<5', 'accelerate', 'safetensors', 'peft>=0.13', 'huggingface_hub', 'opencv-python-headless<5', 'pillow', 'kokoro>=0.9.4', 'soundfile', 'numpy'];
  if (!step('Installing the picture and voice libraries', 'uv', ['pip', 'install', '--python', py, '-c', constraints, ...pkgs])) return;
  // Kokoro's English reader needs this language pack. Installing it here stops it trying pip at run time.
  const spacyModel = 'https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl';
  if (!step('Installing the English language pack for the narrator', 'uv', ['pip', 'install', '--python', py, '-c', constraints, spacyModel])) return;
  if (process.argv.includes('--skip-models')) return ok('Engines installed. Models download on first use.');
  if (!step('Downloading the narrator voice (about 350 MB)', py, [path.join(ROOT, 'scripts', 'story_voice.py'), '--download'])) return;
  const model = intelMac ? 'light' : 'sdxl';
  if (!step(`Downloading the picture models (${intelMac ? 'light engine, about 5 GB' : 'about 10 GB'})`, py, [path.join(ROOT, 'scripts', 'story_images.py'), '--download', '--model', model])) return;
  step('Checking the GPU', py, [path.join(ROOT, 'scripts', 'story_images.py'), '--check']);
  ok('Story Movie engines ready');
}

console.log(problems ? `\n${problems} thing(s) to fix, then run this again.\n` : '\nAll good. Start the app with: npm start\n');
process.exit(problems ? 1 : 0);
