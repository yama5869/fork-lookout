import { GitHubError } from './github.js';

const QUERY = `query($q: String!) {
  search(query: $q, type: ISSUE, first: 50) {
    nodes {
      ... on PullRequest {
        number title url state closedAt author { login } repository { nameWithOwner isPrivate }
        comments(last: 20) { nodes { url createdAt author { login } } }
        reviews(last: 20) { nodes { url submittedAt state author { login } } }
      }
    }
  }
}`;

/** The 50 most recently updated pull requests to repositories of others. */
export async function listPulls(client, login = '@me') {
  const q = `is:pr author:${login} -user:${login} sort:updated-desc`;
  const { data, errors } = await client.graphql(QUERY, { q });
  if (!data?.search) throw new GitHubError(errors?.[0]?.message ?? 'GitHub returned no pull requests');
  return { pulls: data.search.nodes.filter((n) => n?.number), warnings: (errors ?? []).map((e) => e.message) };
}

const KINDS = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes' };
const time = (s) => (s ? Date.parse(s) : 0);

/**
 * `before` is what the last run saved, or undefined on the first run, which only
 * sets the baseline. A pull request that the last run did not see is compared
 * with the time of that run.
 */
export function checkPull(node, before) {
  const known = before?.seen[node.url];
  const since = known ? known.activityAt : before?.checkedAt;
  const activity = [
    ...node.comments.nodes.map((c) => ({ kind: 'comment', at: c.createdAt, url: c.url, author: c.author })),
    ...node.reviews.nodes.map((r) => ({ kind: KINDS[r.state] ?? 'comment', at: r.submittedAt, url: r.url, author: r.author })),
  ]
    .filter((a) => a.at)
    .sort((a, b) => time(a.at) - time(b.at));
  const state = node.state.toLowerCase();
  const replies = before
    ? activity
        .filter((a) => time(a.at) > time(since) && (a.author?.login ?? 'ghost') !== node.author?.login)
        .map((a) => ({ ...a, author: a.author?.login ?? 'ghost' }))
    : [];
  const changed = known
    ? known.state !== state
    : Boolean(before) && state !== 'open' && time(node.closedAt) > time(before.checkedAt);
  return {
    pull: `${node.repository.nameWithOwner}#${node.number}`,
    title: node.title,
    url: node.url,
    private: node.repository.isPrivate,
    state,
    // Never move backwards when the newest comment is deleted: older ones would look new.
    activityAt: [known?.activityAt, activity.at(-1)?.at].filter(Boolean).sort((a, b) => time(b) - time(a))[0] ?? null,
    replies,
    news: [...(changed ? [state === 'open' ? 'reopened' : state] : []), ...(replies.length ? ['reply'] : [])],
  };
}

export const nextPulls = (results, checkedAt) => ({
  checkedAt,
  seen: Object.fromEntries(results.map((r) => [r.url, { state: r.state, activityAt: r.activityAt }])),
});
