import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ID_RE = /^[a-z0-9]{6,20}$/;
export const newId = () => Date.now().toString(36) + crypto.randomBytes(2).toString('hex');

// A folder of jobs, one sub-folder per id with a job.json inside. Used for reels (jobs/) and story movies (stories/).
export function makeStore(base) {
  const dirOf = (id) => {
    if (!ID_RE.test(id)) throw new Error(`Bad id: ${id}`);
    return path.join(base, id);
  };
  const exists = (id) => ID_RE.test(id) && fs.existsSync(path.join(base, id, 'job.json'));
  const read = (id) => JSON.parse(fs.readFileSync(path.join(dirOf(id), 'job.json'), 'utf8').replace(/^\uFEFF/, ''));
  const write = (job) => {
    const file = path.join(dirOf(job.id), 'job.json');
    job.updatedAt = new Date().toISOString();
    fs.writeFileSync(file + '.tmp', JSON.stringify(job, null, 2));
    fs.renameSync(file + '.tmp', file);
    return job;
  };
  const update = (id, patch) => write({ ...read(id), ...patch });
  const setStatus = (id, status, message = '', progress) => {
    const patch = { status, message };
    if (progress !== undefined) patch.progress = progress;
    return update(id, patch);
  };
  const list = () =>
    fs.existsSync(base)
      ? fs
          .readdirSync(base)
          .filter(exists)
          .map(read)
          .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      : [];
  return { base, dirOf, exists, read, write, update, setStatus, list };
}
