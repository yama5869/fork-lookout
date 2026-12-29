import { GitHubError } from './github.js';

const AUTHOR = 'author { __typename login } authorAssociation';
const COMMENTS = `comments(last: 20) { nodes { url createdAt ${AUTHOR} } }`;
const QUERY = `query($pulls: String!, $issues: String!) {
  pulls: search(query: $pulls, type: ISSUE, first: 50) {
    nodes {
      ... on PullRequest {
        number title url state closedAt author { login } repository { nameWithOwner isPrivate }
        mergeable headRefOid mergedBy { login }
        ${COMMENTS}
        reviews(last: 20) { nodes { url submittedAt state authorCanPushToRepository commit { oid } ${AUTHOR} } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 100) { nodes {
          ... on CheckRun { name conclusion }
          ... on StatusContext { context state }
        } } } } } }
      }
    }
  }
  issues: search(query: $issues, type: ISSUE, first: 50) {
    nodes {
      ... on Issue {
        number title url state closedAt author { login } repository { nameWithOwner isPrivate }
        ${COMMENTS}
      }
    }
  }
}`;

/** The 50 most recently updated pull requests, and as many issues, in repositories of others. */
export async function listPulls(client, login = '@me') {
  const q = (type) => `is:${type} author:${login} -user:${login} sort:updated-desc`;
  const { data, errors = [] } = await client.graphql(QUERY, { pulls: q('pr'), issues: q('issue') });
  if (!data?.pulls || !data.issues) throw new GitHubError(errors[0]?.message ?? 'GitHub returned no pull requests');
  const pulls = data.pulls.nodes.filter((n) => n?.number);
  const issues = data.issues.nodes.filter((n) => n?.number);
  return {
    pulls,
    issues,
    maintainers: findMaintainers([...pulls, ...issues]),
    // Not every token may read check results. The rest of the answer is still good.
    warnings: errors.filter((e) => !e.path?.includes('statusCheckRollup')).map((e) => e.message),
  };
}

const person = (repo, login) => `${repo}/${login}`.toLowerCase();

/**
 * Who can accept a change, as far as the answer shows. GitHub hides most
 * memberships of organizations, so what people did counts too.
 */
function findMaintainers(nodes) {
  const found = new Set();
  for (const node of nodes) {
    const add = (login) => login && found.add(person(node.repository.nameWithOwner, login));
    // You can merge your own pull request only if you are one.
    add(node.mergedBy?.login);
    for (const a of [...node.comments.nodes, ...(node.reviews?.nodes ?? [])]) {
      if (a.authorCanPushToRepository || ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(a.authorAssociation)) add(a.author?.login);
    }
  }
  return found;
}

const isBot = (author) => author?.__typename === 'Bot';
const FAILED = ['FAILURE', 'TIMED_OUT', 'ERROR'];

/** Checks that failed. One that was cancelled, or waits for approval, says nothing about the change. */
function failedChecks(node) {
  const rollup = node.commits?.nodes[0]?.commit.statusCheckRollup;
  return (rollup?.contexts.nodes ?? []).filter((c) => FAILED.includes(c?.conclusion ?? c?.state)).map((c) => c.name ?? c.context);
}

/** A maintainer asked for changes, and nothing was pushed since. */
function changesRequested(node, isMaintainer) {
  const last = new Map();
  for (const r of node.reviews?.nodes ?? []) {
    if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state)) last.set(r.author?.login, r);
  }
  return [...last.values()].some((r) => r.state === 'CHANGES_REQUESTED' && r.commit?.oid === node.headRefOid && isMaintainer(r.author));
}

const KINDS = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes' };
const time = (s) => (s ? Date.parse(s) : 0);

/**
 * For pull requests and issues. `before` is what the last run saved, or undefined
 * on the first run, which only sets the baseline. One that the last run did not
 * see is compared with the time of that run.
 */
export function checkPull(node, before, maintainers = new Set()) {
  const known = before?.seen[node.url];
  const since = known ? known.activityAt : before?.checkedAt;
  const repo = node.repository.nameWithOwner;
  const isMaintainer = (author) => Boolean(author) && maintainers.has(person(repo, author.login));
  const activity = [
    ...node.comments.nodes.map((c) => ({ kind: 'comment', at: c.createdAt, url: c.url, author: c.author })),
    ...(node.reviews?.nodes ?? []).map((r) => ({ kind: KINDS[r.state] ?? 'comment', at: r.submittedAt, url: r.url, author: r.author })),
  ]
    .filter((a) => a.at)
    .sort((a, b) => time(a.at) - time(b.at));
  const state = node.state.toLowerCase();
  const replies = before
    ? activity
        .filter((a) => time(a.at) > time(since) && !isBot(a.author) && (a.author?.login ?? 'ghost') !== node.author?.login)
        .map((a) => ({ ...a, author: a.author?.login ?? 'ghost', maintainer: isMaintainer(a.author) }))
    : [];
  const changed = known
    ? known.state !== state
    : Boolean(before) && state !== 'open' && time(node.closedAt) > time(before.checkedAt);
  const checks = state === 'open' ? failedChecks(node) : [];
  // GitHub works out conflicts only when asked, and answers UNKNOWN until it is done.
  const conflict = node.mergeable === 'CONFLICTING' || (node.mergeable === 'UNKNOWN' && known?.needs?.includes('conflict'));
  const needs = state === 'open'
    ? [
        ...(changesRequested(node, isMaintainer) ? ['changes'] : []),
        ...(checks.length ? ['checks'] : []),
        ...(conflict ? ['conflict'] : []),
      ]
    : [];
  return {
    pull: `${repo}#${node.number}`,
    title: node.title,
    url: node.url,
    private: node.repository.isPrivate,
    state,
    needs,
    failedChecks: checks,
    // Never move backwards when the newest comment is deleted: older ones would look new.
    activityAt: [known?.activityAt, activity.at(-1)?.at].filter(Boolean).sort((a, b) => time(b) - time(a))[0] ?? null,
    replies,
    news: [
      ...(changed ? [state === 'open' ? 'reopened' : state] : []),
      ...(replies.length ? ['reply'] : []),
      ...(before && needs.some((n) => !known?.needs?.includes(n)) ? ['needs'] : []),
    ],
  };
}

export const nextPulls = (results, checkedAt) => ({
  checkedAt,
  seen: Object.fromEntries(results.map((r) => [r.url, { state: r.state, activityAt: r.activityAt, needs: r.needs }])),
});
