import { setTimeout as sleep } from 'node:timers/promises';
import { TEXT, latestReplies, needsText, pullStatus, replyText, statusText } from './format.js';

// Discord refuses messages above these sizes.
const MAX_EMBEDS = 10;
const MAX_MESSAGE = 6000;
const MAX_TITLE = 256;
const MAX_DESCRIPTION = 2000;

const cut = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
/** Names come from other people: show them as text, not as formatting. */
const plain = (s) => s.replace(/[\\*_~`|>[\]()#]/g, '\\$&');

/** Checked before any work is done. The URL is a secret, so no message repeats it. */
export function checkWebhookUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('The Discord webhook URL is not a valid URL.');
  }
  const local = url.protocol === 'http:' && url.hostname === '127.0.0.1';
  const discord = url.protocol === 'https:' && /^((ptb|canary)\.)?discord(app)?\.com$/.test(url.hostname);
  if (!(local || discord) || !url.pathname.startsWith('/api/webhooks/')) {
    throw new Error('The Discord webhook URL must start with https://discord.com/api/webhooks/');
  }
  return url;
}

/**
 * What is worth a message. New commits alone are not: a busy upstream has some
 * every day. Private forks are left out, since a channel may be public.
 */
const worthPosting = (r) => !r.private && r.news.some((n) => n !== 'behind');

function newsLines(r, t, archived) {
  const lines = r.newReleases.map((x) => `**${t.newRelease}**: [${plain(x.tag)}](${x.url})${x.prerelease ? t.pre : ''}`);
  if (r.news.includes('archived')) {
    lines.push(`**${archived}**`);
    if (r.successorsError) lines.push(plain(t.successorsError(r)));
    else if (!r.successors.length) lines.push(t.noSuccessors);
    else lines.push(t.successors, ...r.successors.map((s) => `- [${plain(t.successor(s))}](${s.url})`));
  }
  return lines;
}

function repoEmbed(r, t) {
  const lines = r.available ? newsLines(r, t, t.repoArchived) : [t.noRepo];
  while (lines.join('\n').length > MAX_DESCRIPTION) lines.pop();
  return {
    title: cut(r.repo, MAX_TITLE),
    url: `https://github.com/${r.repo}`,
    description: lines.join('\n'),
    color: r.available && !r.archived ? 0x2da44e : 0xd29922,
  };
}

const MAX_NAMES = 10;
const nameList = (names) => names.slice(0, MAX_NAMES).map(plain).join(', ') + (names.length > MAX_NAMES ? ` (+${names.length - MAX_NAMES})` : '');

function embed(r, t) {
  if (!r.upstream) {
    return { title: cut(r.fork, MAX_TITLE), url: `https://github.com/${r.fork}`, description: t.unavailable, color: 0xd29922 };
  }
  const lines = newsLines(r, t, t.archived);
  lines.push(`${plain(r.fork)}: ${plain(statusText(r, t))}`);
  // Drop whole lines, so that a link is never cut in half.
  while (lines.join('\n').length > MAX_DESCRIPTION) lines.splice(-2, 1);
  return {
    title: cut(r.upstream, MAX_TITLE),
    url: `https://github.com/${r.upstream}`,
    description: lines.join('\n'),
    color: r.archived ? 0xd29922 : 0x2da44e,
  };
}

const MAX_NEED = 300;
const PULL_COLORS = { merged: 0x8250df, closed: 0xcf222e, open: 0x0969da };

function pullEmbed(r, t) {
  const { shown, hidden } = latestReplies(r);
  const lines = shown.map((a) => `[${plain(replyText(a, t))}](${a.url})`);
  if (hidden) lines.push(t.earlier(hidden));
  if (r.news.some((n) => ['reopened', 'merged', 'closed'].includes(n))) lines.unshift(`**${pullStatus(r, t)}**`);
  if (r.needs.length) lines.unshift(`**${t.needsYou}**`, ...needsText(r, t).map((s) => `- ${plain(cut(s, MAX_NEED))}`));
  return {
    title: cut(`${r.pull} ${r.title}`, MAX_TITLE),
    url: r.url,
    description: lines.join('\n'),
    color: r.needs.length ? 0xd29922 : PULL_COLORS[r.state],
  };
}

/** `firstRun` and `firstPulls`: nothing was watched before, so say hello instead. */
export function discordMessages(forks, { lang = 'en', firstRun = false, repos = [], pulls = [], issues = [], firstPulls = false } = {}) {
  const t = TEXT[lang];
  const visible = [...pulls, ...issues].filter((r) => !r.private);
  const open = (list) => list.filter((r) => !r.private && r.state === 'open').length;
  const pullNews = visible.filter((r) => r.news.length);
  const added = repos.filter((r) => r.added && !r.private).map((r) => r.repo);
  // Otherwise a working setup stays silent, and looks broken, until there is news.
  const hello = [
    ...(firstRun ? [t.watching(forks.filter((r) => !r.private).length)] : []),
    ...(added.length ? [t.watchingRepos(nameList(added))] : []),
    ...(firstPulls && open(pulls) ? [t.watchingPulls(open(pulls))] : []),
    ...(firstPulls && open(issues) ? [t.watchingIssues(open(issues))] : []),
  ];
  const embeds = [
    ...(hello.length ? [{ title: 'fork-lookout', description: hello.join('\n'), color: 0x2da44e }] : []),
    ...pullNews.filter((r) => r.needs.length).map((r) => pullEmbed(r, t)),
    ...(firstRun ? [] : forks.filter(worthPosting).map((r) => embed(r, t))),
    ...repos.filter(worthPosting).map((r) => repoEmbed(r, t)),
    ...pullNews.filter((r) => !r.needs.length).map((r) => pullEmbed(r, t)),
  ];
  const messages = [];
  let size = Infinity;
  for (const e of embeds) {
    const length = e.title.length + e.description.length;
    if (size + length > MAX_MESSAGE || messages.at(-1).embeds.length === MAX_EMBEDS) {
      messages.push({ embeds: [] });
      size = 0;
    }
    messages.at(-1).embeds.push(e);
    size += length;
  }
  return messages;
}

export async function sendToDiscord(url, messages) {
  for (const message of messages) await post(url, message);
}

async function post(url, message, triesLeft = 3) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'fork-lookout', allowed_mentions: { parse: [] }, ...message }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new Error(`Could not reach Discord: ${err.cause?.code ?? err.name}`);
  }
  const body = await res.text();
  if (res.ok) return;
  if (res.status === 429 && triesLeft > 1) {
    let wait = 1;
    try {
      wait = Number(JSON.parse(body).retry_after) || 1;
    } catch {
      // Not JSON: wait the default time.
    }
    await sleep(Math.min(wait, 60) * 1000);
    return post(url, message, triesLeft - 1);
  }
  const hint = [401, 404].includes(res.status) ? ' The webhook may have been deleted.' : '';
  throw new Error(`Discord refused the message (HTTP ${res.status}).${hint}`);
}
