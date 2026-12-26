import { findSuccessors, newerThan, readReleases } from './check.js';
import { GitHubError } from './github.js';

const PER_REQUEST = 25;
const FIELDS = `
fragment repo on Repository {
  nameWithOwner url isPrivate isArchived archivedAt
  releases(first: 10, orderBy: { field: CREATED_AT, direction: DESC }) {
    nodes { tagName publishedAt isPrerelease isDraft url }
  }
}`;

/** Accepts names and GitHub URLs, separated by spaces, commas or new lines. */
export function parseRepos(values = []) {
  const repos = new Map();
  for (const word of values.flatMap((v) => v.split(/[\s,]+/)).filter(Boolean)) {
    const name = word.replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '').replace(/\.git$/i, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(name)) throw new Error(`--watch needs owner/name, not "${word}"`);
    if (!repos.has(name.toLowerCase())) repos.set(name.toLowerCase(), name);
  }
  return [...repos.values()];
}

/** One entry per name: { name, node }, node being null when there is no such repository. */
export async function listRepos(client, names) {
  const found = [];
  const warnings = [];
  for (let i = 0; i < names.length; i += PER_REQUEST) {
    const part = names.slice(i, i + PER_REQUEST);
    const params = part.map((_, n) => `$owner${n}: String!, $name${n}: String!`).join(', ');
    const fields = part.map((_, n) => `r${n}: repository(owner: $owner${n}, name: $name${n}) { ...repo }`).join('\n');
    const variables = Object.fromEntries(part.flatMap((full, n) => {
      const [owner, name] = full.split('/');
      return [[`owner${n}`, owner], [`name${n}`, name]];
    }));
    const { data, errors = [] } = await client.graphql(`query(${params}) { ${fields} } ${FIELDS}`, variables);
    if (!data) throw new GitHubError(errors[0]?.message ?? 'GitHub returned no repositories');
    part.forEach((name, n) => {
      const node = data[`r${n}`] ?? null;
      const problems = errors.filter((e) => e.path?.[0] === `r${n}`);
      const missing = problems.some((e) => e.type === 'NOT_FOUND');
      if (node || missing) found.push({ name, node });
      // Anything else, e.g. an organization that blocks this token, does not mean it is gone.
      if (!missing) for (const e of problems) warnings.push(`${name}: ${e.message}`);
      if (!node && !problems.length) warnings.push(`${name}: GitHub gave no answer`);
    });
  }
  return { found, warnings };
}

/** `known` is what an earlier run saved. A repository seen for the first time only sets the baseline. */
export async function checkRepo(client, { name, node }, known) {
  if (!node) {
    // Once gone, only the last run knows whether it was private.
    return { repo: name, private: known?.private ?? false, available: false, added: false, news: known && !known.gone ? ['unavailable'] : [] };
  }
  const releases = readReleases(node);
  const result = {
    repo: node.nameWithOwner,
    // The name it is remembered by, which stays the same when it is renamed.
    watched: name,
    url: node.url,
    private: node.isPrivate,
    available: true,
    added: !known,
    archived: node.isArchived,
    latestRelease: releases[0] ?? null,
    newReleases: known ? newerThan(releases, known.releasedAt) : [],
    news: [],
  };
  if (result.newReleases.length) result.news.push('release');
  if (known && node.isArchived && !known.archived) result.news.push('archived');
  if (node.isArchived) {
    try {
      result.successors = await findSuccessors(client, { nameWithOwner: node.nameWithOwner, parent: node });
    } catch (err) {
      result.successors = [];
      result.successorsError = err.message;
    }
  }
  return result;
}

export const repoKey = (name) => name.toLowerCase();

export function nextRepos(seen, results) {
  const repos = { ...seen };
  for (const r of results) {
    const key = repoKey(r.watched ?? r.repo);
    const before = seen[key];
    if (!r.available) {
      // A name that never existed is not remembered: it is probably a typo.
      if (before) repos[key] = { ...before, gone: true };
      continue;
    }
    // Never move backwards when the newest release is deleted: older ones would look new.
    const dates = [before?.releasedAt, r.latestRelease?.publishedAt].filter(Boolean);
    dates.sort((a, b) => Date.parse(b) - Date.parse(a));
    repos[key] = { private: r.private, archived: r.archived, releasedAt: dates[0] ?? null };
  }
  return repos;
}
