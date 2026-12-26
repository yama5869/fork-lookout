import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { checkAll, listForks } from './check.js';
import { checkWebhookUrl, discordMessages, sendToDiscord } from './discord.js';
import { formatText, languages } from './format.js';
import { createClient, findToken } from './github.js';
import { defaultStatePath, loadState, nextState, saveState } from './state.js';

const HELP = `Usage: fork-lookout [options]

Shows, for each of your GitHub forks, how far it is behind its upstream, new
upstream releases since the last run, and active alternatives when the upstream
is archived. It only reads from GitHub.

Options:
  --user <login>   check someone else's public forks
  --new            show only forks with news since the last run
  --peek           do not remember this run
  --json           print JSON
  --discord        also post new releases, and upstreams that were archived or
                   disappeared, to the Discord webhook in DISCORD_WEBHOOK_URL
  --lang <en|ja>   output language (default: from your system)
  --state <file>   where to remember the last run
                   (default: ~/.fork-lookout/state.json)
  -h, --help       show this help
  -v, --version    show the version`;

const OPTIONS = {
  user: { type: 'string' },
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

/** Exit codes: 0 fine, 1 failed, 2 wrong usage. */
export async function main(argv) {
  let opts;
  try {
    opts = parseArgs({ args: argv, options: OPTIONS }).values;
    if (opts.lang && !languages.includes(opts.lang)) throw new Error(`--lang must be one of: ${languages.join(', ')}`);
    if (opts.user === '' || opts.state === '') throw new Error('--user and --state need a value');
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
    const { forks, warnings } = await listForks(client, opts.user);
    for (const w of warnings) console.error(`fork-lookout: warning: ${w}`);
    const results = await checkAll(client, forks, seen);
    if (opts.json) {
      console.log(JSON.stringify(opts.new ? results.filter((r) => r.news.length) : results, null, 2));
    } else {
      console.log(formatText(results, { lang, onlyNew: opts.new }));
    }
    // Before saving: if Discord is down, the next run reports the same news again.
    if (webhook) {
      const firstRun = Object.keys(seen).length === 0 && results.length > 0;
      await sendToDiscord(webhook, discordMessages(results, { lang, firstRun }));
    }
    if (!opts.peek) await saveState(statePath, nextState(seen, results));
    return 0;
  } catch (err) {
    console.error(`fork-lookout: ${err.message}`);
    return 1;
  }
}
