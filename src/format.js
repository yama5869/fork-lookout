const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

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

function formatFork(r, t) {
  const mark = r.news.length ? '* ' : '  ';
  if (!r.upstream) return `${mark}${r.fork}\n    ${t.unavailable}`;
  const lines = [`${mark}${r.fork} <- ${r.upstream}`];
  lines.push(`    ${statusText(r, t)}`);
  const release = (label, x) => `    ${label}: ${x.tag}${x.prerelease ? t.pre : ''} ${x.publishedAt.slice(0, 10)} ${x.url}`;
  if (r.newReleases.length) lines.push(...r.newReleases.map((x) => release(t.newRelease, x)));
  else if (r.latestRelease) lines.push(release(t.latest, r.latestRelease));
  if (r.archived) {
    lines.push(`    ${t.archived}`);
    if (r.successorsError) lines.push(`    ${t.successorsError(r)}`);
    else if (!r.successors.length) lines.push(`    ${t.noSuccessors}`);
    else lines.push(`    ${t.successors}`, ...r.successors.map((s) => `      ${t.successor(s)}`));
  }
  return lines.join('\n');
}
