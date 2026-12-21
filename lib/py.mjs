import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { STORY_ENV } from './paths.mjs';

// The Python inside .story-env, made by: node scripts/setup.mjs --install-story
export function storyPython() {
  const file = process.platform === 'win32' ? path.join(STORY_ENV, 'Scripts', 'python.exe') : path.join(STORY_ENV, 'bin', 'python');
  return fs.existsSync(file) ? file : null;
}

// Runs a Python script, echoes its output, and calls onLine for each line it prints.
export function runPython(args, { onLine } = {}) {
  const py = storyPython();
  if (!py) return Promise.reject(new Error('The story engines are not installed yet. Run: node scripts/setup.mjs --install-story'));
  return new Promise((resolve, reject) => {
    const p = spawn(py, args, { env: { ...process.env, VIRTUAL_ENV: STORY_ENV, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' } });
    let tail = '';
    let buf = '';
    p.stdout.on('data', (d) => {
      process.stdout.write(d);
      buf += d;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const l of lines) onLine?.(l);
    });
    p.stderr.on('data', (d) => {
      process.stderr.write(d);
      tail = (tail + d).slice(-3000);
    });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Python exited with ${code}\n${tail}`))));
  });
}
