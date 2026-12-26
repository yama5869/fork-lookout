import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { checkAll, listForks } from './check.js';
import { checkWebhookUrl, discordMessages, sendToDiscord } from './discord.js';
import { formatPulls, formatRepos, formatText, languages } from './format.js';
import { createClient, findToken } from './github.js';
import { checkPull, listPulls, nextPulls } from './pulls.js';
import { defaultStatePath, loadState, nextState, saveState } from './state.js';
import { checkRepo, listRepos, nextRepos, parseRepos, repoKey } from './watch.js';

const HELP = `Usage: fork-lookout [options]

Shows, for each of your GitHub forks, how far it is behind its upstream, new
upstream releases since the last run, and active alternatives when the upstream
is archived. Also shows replies to your open pull requests in repositories of
others, and whether they were merged, and new releases of any other repository
you name. It only reads from GitHub.

Options:
  --user <login>   check the forks of someone else, or of an organization
  --watch <repo>   also watch this repository (owner/name or its URL), which
                   need not be a fork of yours; repeat it for more
  --new            show only what has news since the last run
  --peek           do not remember this run
  --json           print JSON
  --discord        also post the news to the Discord webhook in
                   DISCORD_WEBHOOK_URL (not for new commits alone)
  --lang <en|ja>   output language (default: from your system)
  --state <file>   where to remember the last run
                   (default: ~/.fork-lookout/state.json)
  -h, --help       show this help
  -v, --version    show the version`;

const OPTIONS = {
  user: { type: 'string' },
  watch: { type: 'string', multiple: true },
  new: { type: 'boolean', default: false },
  peek: { type: 'boolean', default: false },
  json: { type: 'boolean', default: false },
  discord: { type: 'boolean', default: false },
  lang: { type: 'string' },
  state: { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
  version: { type: 'boolean', short: 'v', default: false },
};

const systemLang = () => (Intl.DateTimeFormat().resolvedOptions().locale.startsWith('ja') ? 'ja' : 'en');

/** Null when GitHub does not answer: the forks are still worth reporting. */
async function findPulls(client, login, before) {
  try {
    const { pulls, warnings } = await listPulls(client, login);
    for (const w of warnings) console.error(`fork-lookout: warning: ${w}`);
    return pulls.map((p) => checkPull(p, before));
  } catch (err) {
    console.error(`fork-lookout: warning: could not check pull requests: ${err.message}`);
    return null;
  }
}

/** Null when GitHub does not answer, like findPulls. */
async function findRepos(client, names, seen) {
  if (!names.length) return [];
  try {
    const { found, warnings } = await listRepos(client, names);
    for (const w of warnings) console.error(`fork-lookout: warning: could not check ${w}`);
    const results = await Promise.all(found.map((f) => checkRepo(client, f, seen[repoKey(f.name)])));
    for (const r of results) {
      if (!r.available && !seen[repoKey(r.repo)]) console.error(`fork-lookout: warning: no repository ${r.repo}, or this token cannot see it`);
    }
    return results;
  } catch (err) {
    console.error(`fork-lookout: warning: could not check watched repositories: ${err.message}`);
    return null;
  }
}

/** Exit codes: 0 fine, 1 failed, 2 wrong usage. */
export async function main(argv) {
  let opts;
  let watch;
  try {
    opts = parseArgs({ args: argv, options: OPTIONS }).values;
    if (opts.lang && !languages.includes(opts.lang)) throw new Error(`--lang must be one of: ${languages.join(', ')}`);
    if (opts.user === '' || opts.state === '') throw new Error('--user and --state need a value');
    watch = parseRepos(opts.watch);
  } catch (err) {
    console.error(`fork-lookout: ${err.message}\nTry --help.`);
    return 2;
  }
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  if (opts.version) {
    console.log(JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version);
    return 0;
  }

  try {
    if (opts.discord && !process.env.DISCORD_WEBHOOK_URL) throw new Error('--discord needs DISCORD_WEBHOOK_URL to be set.');
    const webhook = opts.discord ? checkWebhookUrl(process.env.DISCORD_WEBHOOK_URL.trim()) : null;
    const lang = opts.lang ?? systemLang();
    const statePath = opts.state ?? defaultStatePath();
    const seen = await loadState(statePath);
    const client = createClient({ token: await findToken() });
    const { forks, warnings, organization } = await listForks(client, opts.user);
    for (const w of warnings) console.error(`fork-lookout: warning: ${w}`);
    const results = await checkAll(client, forks, seen.forks);
    const who = opts.user?.toLowerCase() ?? '@me';
    const checkedAt = new Date().toISOString();
    // Organizations do not open pull requests.
    const pulls = organization ? [] : await findPulls(client, opts.user, seen.pulls[who]);
    const repos = await findRepos(client, watch, seen.repos);
    const wanted = (r) => !opts.new || r.news.length > 0;
    if (opts.json) {
      const list = { forks: results, pulls: pulls ?? [], repos: repos ?? [] };
      console.log(JSON.stringify(Object.fromEntries(Object.entries(list).map(([k, v]) => [k, v.filter(wanted)])), null, 2));
    } else {
      const pullText = formatPulls(pulls ?? [], { lang, onlyNew: opts.new });
      const repoText = formatRepos(repos ?? [], { lang, onlyNew: opts.new });
      // "Nothing new" would be wrong right above news about something else.
      const quiet = (pullText || repoText) && !results.some(wanted);
      console.log([quiet ? '' : formatText(results, { lang, onlyNew: opts.new }), repoText, pullText].filter(Boolean).join('\n\n'));
    }
    // Before saving: if Discord is down, the next run reports the same news again.
    if (webhook) {
      const firstRun = Object.keys(seen.forks).length === 0 && results.length > 0;
      await sendToDiscord(webhook, discordMessages(results, { lang, firstRun, repos: repos ?? [], pulls: pulls ?? [], firstPulls: !seen.pulls[who] }));
    }
    if (!opts.peek) {
      await saveState(statePath, {
        forks: nextState(seen.forks, results),
        pulls: pulls ? { ...seen.pulls, [who]: nextPulls(pulls, checkedAt) } : seen.pulls,
        repos: nextRepos(seen.repos, repos ?? []),
      });
    }
    return 0;
  } catch (err) {
    console.error(`fork-lookout: ${err.message}`);
    return 1;
  }
}
