#!/usr/bin/env node
// Story movie queue helper used by Claude.
//   node scripts/story.mjs list
//   node scripts/story.mjs next                       -> prints the oldest submitted story as JSON (exit 1 if none)
//   node scripts/story.mjs show <id>
//   node scripts/story.mjs status <id> <state> "message" [progress]
//   node scripts/story.mjs wait                       -> blocks until a story is submitted, prints its id
//   node scripts/story.mjs frame <id> <seconds>       -> saves a still from the finished movie, prints its path
//   node scripts/story.mjs brief <id>                 -> prints the adventure, sizes and rules for writing story.json
import fs from 'node:fs';
import path from 'node:path';
import { stories, loadAdventures, LENGTHS, STORY_FORMATS, VOICES } from '../lib/stories.mjs';
import { runFfmpeg } from '../lib/ff.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const submitted = () => stories.list().filter((j) => j.status === 'submitted').reverse();

switch (cmd) {
  case 'list':
    for (const j of stories.list()) console.log(`${j.id}  ${j.status.padEnd(9)}  ${j.settings?.childName || '(no name)'}  ${j.settings?.adventureId || ''}  ${j.message || ''}`);
    break;
  case 'next': {
    const job = submitted()[0];
    if (!job) {
      console.error('No submitted stories.');
      process.exit(1);
    }
    console.log(JSON.stringify(job, null, 2));
    break;
  }
  case 'show':
    console.log(JSON.stringify(stories.read(rest[0]), null, 2));
    break;
  case 'status': {
    const [id, state, message = '', progress] = rest;
    if (!['draft', 'submitted', 'working', 'done', 'error'].includes(state)) {
      console.error('State must be draft | submitted | working | done | error');
      process.exit(1);
    }
    stories.setStatus(id, state, message, progress === undefined ? undefined : Number(progress));
    console.log(`${id} -> ${state} ${message}`);
    break;
  }
  case 'wait':
    for (;;) {
      const job = submitted()[0];
      if (job) {
        console.log(job.id);
        break;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    break;
  case 'frame': {
    const [id, sec = '5'] = rest;
    const job = stories.read(id);
    if (!job.output) {
      console.error('That story has no movie yet.');
      process.exit(1);
    }
    const dir = stories.dirOf(id);
    fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
    const name = `frames/movie-${String(sec).replace('.', '_')}.jpg`;
    await runFfmpeg(['-ss', String(sec), '-i', job.output, '-frames:v', '1', '-vf', 'scale=960:-2', '-q:v', '3', name], { cwd: dir });
    console.log(path.join(dir, name));
    break;
  }
  case 'brief': {
    const job = stories.read(rest[0]);
    const s = job.settings || {};
    const adv = loadAdventures().find((a) => a.id === s.adventureId);
    const len = LENGTHS[s.length] || LENGTHS[3];
    console.log(
      JSON.stringify(
        {
          photo: path.join(stories.dirOf(job.id), job.photo),
          settings: s,
          changes: job.changes,
          revision: job.revision,
          adventure: adv,
          target: { minutes: Number(s.length) || 3, scenes: len.scenes, narrationWords: len.words },
          format: STORY_FORMATS[s.format] || STORY_FORMATS['16x9'],
          voice: VOICES.find((v) => v.id === s.voice) || VOICES[0],
        },
        null,
        2,
      ),
    );
    break;
  }
  default:
    console.error('Commands: list | next | show <id> | status <id> <state> "msg" [progress] | wait | frame <id> <sec> | brief <id>');
    process.exit(1);
}
