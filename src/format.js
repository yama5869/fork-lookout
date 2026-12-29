const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const MAX_CHECKS = 3;
const nameChecks = ({ failedChecks: names }) => names.slice(0, MAX_CHECKS).join(', ') + (names.length > MAX_CHECKS ? ` (+${names.length - MAX_CHECKS})` : '');

export const TEXT = {
  en: {
    none: 'No forks found.',
    quiet: 'Nothing new.',
    unavailable: 'upstream is gone, or this token cannot see it',
    same: 'up to date',
    behind: (r) => `${plural(r.behind, 'commit')} behind`,
    ahead: (r) => `up to date, plus ${plural(r.ahead, 'commit')} of your own`,
    diverged: (r) => `${plural(r.behind, 'commit')} behind, plus ${plural(r.ahead, 'commit')} of your own`,
    unrelated: 'could not be compared: no shared history',
    empty: 'could not be compared: a repository is empty',
    unknown: (r) => `could not be compared: ${r.error}`,
    archived: 'upstream is archived (no longer developed)',
    successors: 'still active forks of it:',
    noSuccessors: 'no active forks of it found',
    successorsError: (r) => `could not look for active forks: ${r.successorsError}`,
    successor: (s) => `${s.name} (${plural(s.stars, 'star')}, last push ${s.pushedAt.slice(0, 10)})`,
    newRelease: 'new release',
    latest: 'latest release',
    pre: ' (pre-release)',
    repos: 'Repositories you watch:',
    noRepo: 'gone, or this token cannot see it',
    repoArchived: 'archived (no longer developed)',
    noRelease: 'no releases',
    needsYou: 'Needs your attention:',
    pulls: 'Your pull requests to others:',
    issues: 'Issues you opened in repositories of others:',
    needs: {
      changes: () => 'a maintainer asked for changes',
      checks: (r) => `checks failed: ${nameChecks(r)}`,
      conflict: () => 'conflicts with the branch it should be merged into',
    },
    maintainer: (name) => `${name} (maintainer)`,
    open: 'open',
    merged: 'merged',
    closed: 'closed without merging',
    issueClosed: 'closed',
    reopened: 'reopened',
    comment: (a) => `new comment by ${a}`,
    approved: (a) => `approved by ${a}`,
    changes: (a) => `changes requested by ${a}`,
    earlier: (n) => `and ${n} earlier`,
    watchingPulls: (n) => `Now watching ${plural(n, 'open pull request')} of yours. You will hear about replies, when one is merged or closed, and when one needs your attention.`,
    watchingIssues: (n) => `Now watching ${plural(n, 'open issue')} of yours. You will hear about replies, and when one is closed.`,
    watchingRepos: (names) => `Now also watching ${names}. You will hear about new releases, and when it is archived or disappears.`,
    watching: (n) => `Now watching the upstreams of ${plural(n, 'fork')}. You will hear about new releases, and about upstreams that are archived or disappear.`,
  },
  ja: {
    none: 'フォークが見つかりませんでした。',
    quiet: '新しい動きはありません。',
    unavailable: 'フォーク元が消えたか、このトークンでは見えません',
    same: '最新です',
    behind: (r) => `${r.behind} コミット遅れています`,
    ahead: (r) => `最新です（独自のコミットが ${r.ahead} 件）`,
    diverged: (r) => `${r.behind} コミット遅れています（独自のコミットが ${r.ahead} 件）`,
    unrelated: '比較できません: 共通の履歴がありません',
    empty: '比較できません: 空のリポジトリです',
    unknown: (r) => `比較できません: ${r.error}`,
    archived: 'フォーク元はアーカイブ済みです（開発終了）',
    successors: '今も動いている別のフォーク:',
    noSuccessors: '今も動いている別のフォークは見つかりませんでした',
    successorsError: (r) => `別のフォークを探せませんでした: ${r.successorsError}`,
    successor: (s) => `${s.name}（スター ${s.stars}、最終 push ${s.pushedAt.slice(0, 10)}）`,
    newRelease: '新しいリリース',
    latest: '最新リリース',
    pre: '（プレリリース）',
    repos: '見張っているリポジトリ:',
    noRepo: '消えたか、このトークンでは見えません',
    repoArchived: 'アーカイブ済みです（開発終了）',
    noRelease: 'リリースはありません',
    needsYou: '対応が必要です:',
    pulls: '他の人のリポジトリに出した PR:',
    issues: '他の人のリポジトリに出した Issue:',
    needs: {
      changes: () => '管理者が修正を求めています',
      checks: (r) => `自動チェックが失敗しています: ${nameChecks(r)}`,
      conflict: () => '取り込み先と衝突しています',
    },
    maintainer: (name) => `管理者の ${name}`,
    open: '受付中',
    merged: 'マージされました',
    closed: 'マージされずに閉じられました',
    issueClosed: '閉じられました',
    reopened: '再開されました',
    comment: (a) => `${a} さんから新しいコメント`,
    approved: (a) => `${a} さんが承認`,
    changes: (a) => `${a} さんが修正を依頼`,
    earlier: (n) => `ほか ${n} 件`,
    watchingPulls: (n) => `受付中の PR ${n} 件の見張りを始めました。返事、マージ、クローズと、対応が必要になったことをお知らせします。`,
    watchingIssues: (n) => `受付中の Issue ${n} 件の見張りを始めました。返事とクローズをお知らせします。`,
    watchingRepos: (names) => `${names} の見張りを始めました。新しいリリース、アーカイブ、削除をお知らせします。`,
    watching: (n) => `${n} 件のフォークの見張りを始めました。フォーク元の新しいリリース、アーカイブ、削除をお知らせします。`,
  },
};

export const languages = Object.keys(TEXT);

export function statusText(r, t) {
  const status = t[r.status];
  return typeof status === 'function' ? status(r) : status;
}

export function formatText(results, { lang = 'en', onlyNew = false } = {}) {
  const t = TEXT[lang];
  if (!results.length) return t.none;
  const shown = onlyNew ? results.filter((r) => r.news.length) : results;
  if (!shown.length) return t.quiet;
  return shown.map((r) => formatFork(r, t)).join('\n\n');
}

const MAX_REPLIES = 5;
/** The latest replies, and how many older ones were left out. */
export const latestReplies = (r) => ({ shown: r.replies.slice(-MAX_REPLIES), hidden: Math.max(0, r.replies.length - MAX_REPLIES) });
export const pullStatus = (r, t) => {
  if (r.news.includes('reopened')) return t.reopened;
  return r.issue && r.state === 'closed' ? t.issueClosed : t[r.state];
};
export const replyText = (a, t) => t[a.kind](a.maintainer ? t.maintainer(a.author) : a.author);
export const needsText = (r, t) => r.needs.map((n) => t.needs[n](r));

/**
 * Open pull requests or issues, and closed ones only while that is news.
 * `title` names the list in TEXT. Empty when there are none.
 */
export function formatPulls(results, title, { lang = 'en', onlyNew = false } = {}) {
  const t = TEXT[lang];
  const shown = results.filter((r) => r.news.length || (!onlyNew && r.state === 'open'));
  if (!shown.length) return '';
  return [t[title], ...shown.map((r) => {
    const { shown: replies, hidden } = latestReplies(r);
    return [
      `${r.news.length ? '* ' : '  '}${r.pull} ${r.title}`,
      `    ${pullStatus(r, t)} ${r.url}`,
      ...needsText(r, t).map((line) => `    ${line}`),
      ...replies.map((a) => `    ${replyText(a, t)}: ${a.url}`),
      ...(hidden ? [`    ${t.earlier(hidden)}`] : []),
    ].join('\n');
  })].join('\n\n');
}

function formatFork(r, t) {
  const mark = r.news.length ? '* ' : '  ';
  if (!r.upstream) return `${mark}${r.fork}\n    ${t.unavailable}`;
  const lines = [`${mark}${r.fork} <- ${r.upstream}`];
  lines.push(`    ${statusText(r, t)}`);
  lines.push(...releaseLines(r, t), ...archivedLines(r, t, t.archived));
  return lines.join('\n');
}

function releaseLines(r, t) {
  const line = (label, x) => `    ${label}: ${x.tag}${x.prerelease ? t.pre : ''} ${x.publishedAt.slice(0, 10)} ${x.url}`;
  if (r.newReleases.length) return r.newReleases.map((x) => line(t.newRelease, x));
  return r.latestRelease ? [line(t.latest, r.latestRelease)] : [];
}

function archivedLines(r, t, label) {
  if (!r.archived) return [];
  if (r.successorsError) return [`    ${label}`, `    ${t.successorsError(r)}`];
  if (!r.successors.length) return [`    ${label}`, `    ${t.noSuccessors}`];
  return [`    ${label}`, `    ${t.successors}`, ...r.successors.map((s) => `      ${t.successor(s)}`)];
}

/** Repositories named with --watch. Empty when there are none to show. */
export function formatRepos(results, { lang = 'en', onlyNew = false } = {}) {
  const t = TEXT[lang];
  const shown = onlyNew ? results.filter((r) => r.news.length) : results;
  if (!shown.length) return '';
  return [t.repos, ...shown.map((r) => {
    const title = `${r.news.length ? '* ' : '  '}${r.repo}`;
    if (!r.available) return `${title}\n    ${t.noRepo}`;
    const releases = releaseLines(r, t);
    return [title, ...(releases.length ? releases : [`    ${t.noRelease}`]), ...archivedLines(r, t, t.repoArchived)].join('\n');
  })].join('\n\n');
}
