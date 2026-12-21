import { JOBS_DIR } from './paths.mjs';
import { makeStore, ID_RE, newId } from './store.mjs';

const store = makeStore(JOBS_DIR);

export { ID_RE, newId };
export const jobDir = store.dirOf;
export const readJob = store.read;
export const writeJob = store.write;
export const updateJob = store.update;
export const setStatus = store.setStatus;
export const listJobs = store.list;
