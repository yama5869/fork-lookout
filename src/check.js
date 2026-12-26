import { GitHubError } from './github.js';

const FORKS = `
fragment forks on RepositoryConnection {
  pageInfo { hasNextPage endCursor }
  nodes {
    nameWithOwner isPrivate
    defaultBranchRef { name target { oid } }
    parent {
      nameWithOwner url isArchived archivedAt
      defaultBranchRef { name target { oid } }
      releases(first: 10, orderBy: { field: CREATED_AT, direction: DESC }) {
        nodes { tagName publishedAt isPrerelease isDraft url }
      }
    }
  }
}`;
const ARGS = 'first: 25, after: $after, isFork: true, ownerAffiliations: OWNER, orderBy: { field: NAME, direction: ASC }';
const MINE = `query($after: String) { owner: viewer { repositories(${ARGS}) { ...forks } } } ${FORKS}`;
const THEIRS = `query($after: String, $login: String!) { owner: repositoryOwner(login: $login) { __typename repositories(${ARGS}) { ...forks } } } ${FORKS}`;

export async function listForks(client, login) {
  const forks = [];
  const warnings = [];
  let after = null;
  let organization = false;
  do {
    const { data, errors } = await client.graphql(login ? THEIRS : MINE, login ? { after, login } : { after });
    const page = data?.owner?.repositories;
    if (!page) {
      // GitHub answers an unknown login with null, and no error.
      const unknown = login && data?.owner === null && !errors?.length;
      throw new GitHubError(unknown ? `There is no GitHub user or organization named ${login}` : (errors?.[0]?.message ?? 'GitHub returned no repositories'));
    }
    organization = data.owner.__typename === 'Organization';
    // GitHub can answer partly, e.g. when an organization blocks this token.
    for (const e of errors ?? []) warnings.push(e.message);
    forks.push(...page.nodes.filter(Boolean));
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return { forks, warnings, organization };
}

/** status: same | behind | ahead | diverged | unrelated | empty | unknown */
async function compare(client, fork) {
  const base = fork.parent.defaultBranchRef;
  const head = fork.defaultBranchRef;
  if (!base || !head) return { status: 'empty' };
  if (base.target.oid === head.target.oid) return { status: 'same', behind: 0, ahead: 0 };
  const owner = fork.nameWithOwner.split('/')[0];
  const range = `${encodeURIComponent(base.name)}...${owner}:${encodeURIComponent(head.name)}`;
  try {
    // Page 2 leaves out the changed files, which can be huge and are not needed.
    const r = await client.rest(`/repos/${fork.parent.nameWithOwner}/compare/${range}?per_page=1&page=2`);
    return {
      status: r.status === 'identical' ? 'same' : r.status,
      behind: r.behind_by,
      ahead: r.ahead_by,
    };
  } catch (err) {
    if (err.status === 404) return { status: 'unrelated' };
    return { status: 'unknown', error: err.message };
  }
}

/** Published releases, newest first. */
export const readReleases = (repo) =>
  repo.releases.nodes
    .filter((r) => !r.isDraft && r.publishedAt)
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .map(({ tagName, publishedAt, isPrerelease, url }) => ({ tag: tagName, publishedAt, prerelease: isPrerelease, url }));

export const newerThan = (releases, date) => releases.filter((r) => !date || Date.parse(r.publishedAt) > Date.parse(date));

/** Forks of an archived upstream that were still being pushed to after it was archived. */
export async function findSuccessors(client, fork) {
  const { nameWithOwner, archivedAt } = fork.parent;
  const list = await client.rest(`/repos/${nameWithOwner}/forks?sort=stargazers&per_page=100`);
  return list
    .filter((r) => !r.archived && !r.disabled && r.full_name !== fork.nameWithOwner)
    .filter((r) => r.stargazers_count > 0 && Date.parse(r.pushed_at) > Date.parse(archivedAt))
    .sort((a, b) => b.stargazers_count - a.stargazers_count)
    .slice(0, 3)
    .map((r) => ({ name: r.full_name, stars: r.stargazers_count, pushedAt: r.pushed_at, url: r.html_url }));
}

export async function checkFork(client, fork, seen) {
  if (!fork.parent) {
    return { fork: fork.nameWithOwner, private: fork.isPrivate, upstream: null, news: seen?.upstream ? ['unavailable'] : [] };
  }
  const p = fork.parent;
  const result = { fork: fork.nameWithOwner, private: fork.isPrivate, upstream: p.nameWithOwner, archived: p.isArchived };

  const successors = p.isArchived
    ? findSuccessors(client, fork).catch((err) => {
        result.successorsError = err.message;
        return [];
      })
    : [];
  Object.assign(result, await compare(client, fork));
  if (p.isArchived) result.successors = await successors;

  const releases = readReleases(p);
  result.latestRelease = releases[0] ?? null;

  // A fork seen for the first time, or whose upstream changed, only sets the baseline.
  const known = seen?.upstream === p.nameWithOwner ? seen : null;
  result.newReleases = known ? newerThan(releases, known.releasedAt) : [];
  result.news = [];
  if (result.newReleases.length) result.news.push('release');
  if (known && result.behind > (known.behind ?? 0)) result.news.push('behind');
  if (known && p.isArchived && !known.archived) result.news.push('archived');
  return result;
}

export async function checkAll(client, forks, seen, limit = 8) {
  const results = new Array(forks.length);
  let next = 0;
  const worker = async () => {
    while (next < forks.length) {
      const i = next++;
      results[i] = await checkFork(client, forks[i], seen[forks[i].nameWithOwner]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, forks.length) }, worker));
  return results;
}
