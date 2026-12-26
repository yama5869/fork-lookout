import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const defaultStatePath = () => join(homedir(), '.fork-lookout', 'state.json');

export async function loadState(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { forks: {}, pulls: {}, repos: {} };
    throw err;
  }
  try {
    const { version, forks, pulls = {}, repos = {} } = JSON.parse(text);
    if (version === 1 && forks && typeof forks === 'object') return { forks, pulls, repos };
  } catch {
    // Reported below; never overwrite a file we do not understand.
  }
  throw new Error(`${path} is not a fork-lookout state file. Move it away, or pass --state.`);
}

export function nextState(seen, results) {
  const forks = { ...seen };
  for (const r of results) {
    const before = seen[r.fork];
    if (!r.upstream) {
      forks[r.fork] = { upstream: null };
      continue;
    }
    const same = before?.upstream === r.upstream ? before : null;
    // Never move backwards when the newest release is deleted: older ones would look new.
    const dates = [same?.releasedAt, r.latestRelease?.publishedAt].filter(Boolean);
    dates.sort((a, b) => Date.parse(b) - Date.parse(a));
    forks[r.fork] = {
      upstream: r.upstream,
      archived: r.archived,
      // A failed comparison keeps the last known number.
      behind: r.behind ?? same?.behind ?? 0,
      releasedAt: dates[0] ?? null,
    };
  }
  return forks;
}

export async function saveState(path, { forks, pulls, repos }) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify({ version: 1, forks, pulls, repos }, null, 2)}\n`);
  await rename(temp, path);
}
