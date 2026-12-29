import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/fork-lookout.js', import.meta.url));
const ref = (oid, name = 'main') => ({ name, target: { oid } });
const release = (tagName, publishedAt, extra = {}) => ({
  tagName, publishedAt, isPrerelease: false, isDraft: false, url: `https://example.test/${tagName}`, ...extra,
});

let server, url, dir, state, github, requests, posted, discordStatus;

function fork(name, { head = 'a', base = 'a', releases = [], ...parent } = {}) {
  return {
    nameWithOwner: `me/${name}`,
    defaultBranchRef: ref(head),
    parent: {
      nameWithOwner: `up/${name}`, url: '', isArchived: false, archivedAt: null,
      defaultBranchRef: ref(base), releases: { nodes: releases }, ...parent,
    },
  };
}

before(async () => {
  server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    const send = (status, value) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(typeof value === 'string' ? value : JSON.stringify(value));
    };
    if (req.url.startsWith('/api/webhooks/')) {
      posted.push(JSON.parse(body));
      res.writeHead(discordStatus).end();
      return;
    }
    if (github.fail) return send(...github.fail);
    if (req.url === '/graphql') {
      const { variables } = JSON.parse(body);
      if (variables.pulls) {
        if (!github.pulls) return send(200, { errors: [{ message: 'search is down' }] });
        return send(200, { errors: github.pullErrors, data: { pulls: { nodes: github.pulls }, issues: { nodes: github.issues ?? [] } } });
      }
      if (variables.login === 'nobody') return send(200, { data: { owner: null } });
      const i = Number(variables.after ?? 0);
      return send(200, {
        errors: github.errors,
        data: { owner: { __typename: github.type ?? 'User', repositories: {
          nodes: github.pages[i],
          pageInfo: { hasNextPage: i + 1 < github.pages.length, endCursor: String(i + 1) },
        } } },
      });
    }
    const path = decodeURIComponent(req.url.split('?')[0]);
    const answer = github.rest[path];
    return answer ? send(...answer) : send(404, { message: 'Not Found' });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fork lookout 日本語 '));
  state = join(dir, 'sub', 'state.json');
  github = { pages: [[]], rest: {}, pulls: [] };
  requests = [];
  posted = [];
  discordStatus = 204;
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function run(...args) {
  return new Promise((done) => {
    execFile(process.execPath, [BIN, '--lang', 'en', '--state', state, ...args], {
      env: { ...process.env, GH_TOKEN: 'test-token', GITHUB_API_URL: url, GITHUB_GRAPHQL_URL: `${url}/graphql`, DISCORD_WEBHOOK_URL: `${url}/api/webhooks/1/x` },
    }, (err, stdout, stderr) => done({ code: err?.code ?? 0, stdout, stderr }));
  });
}
const json = async (...args) => JSON.parse((await run('--json', ...args)).stdout).forks;
const compared = (status, behind_by, ahead_by) => [200, { status, behind_by, ahead_by }];

test('no forks', async () => {
  const r = await run();
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), 'No forks found.');
});

test('follows pages, sends the token, and only reads', async () => {
  github.pages = [[fork('one')], [fork('two', { base: 'b' })]];
  github.rest['/repos/up/two/compare/main...me:main'] = compared('behind', 3, 0);
  const r = await run();
  assert.match(r.stdout, /me\/one <- up\/one\n {4}up to date/);
  assert.match(r.stdout, /me\/two <- up\/two\n {4}3 commits behind/);
  assert.ok(requests.every((q) => q.auth === 'Bearer test-token'));
  assert.ok(requests.every((q) => q.method === 'GET' || q.url === '/graphql'));
  assert.equal(requests.filter((q) => q.url.includes('/up/one/')).length, 0, 'identical heads need no comparison');
});

test('branch names with special characters', async () => {
  const f = fork('one', { defaultBranchRef: ref('b', 'release/1.x#y') });
  github.pages = [[f]];
  github.rest['/repos/up/one/compare/release/1.x#y...me:main'] = compared('diverged', 1, 2);
  assert.match((await run()).stdout, /1 commit behind, plus 2 commits of your own/);
});

test('the first run is a baseline; later runs report only what is new', async () => {
  const old = release('v1', '2026-01-01T00:00:00Z');
  github.pages = [[fork('one', { releases: [old] }), fork('two')]];
  let r = await run('--new');
  assert.equal(r.stdout.trim(), 'Nothing new.');

  github.pages = [[
    fork('one', { releases: [
      release('v3-draft', null, { isDraft: true }),
      release('v2', '2026-02-01T00:00:00Z', { isPrerelease: true }),
      old,
    ] }),
    fork('two'),
  ]];
  r = await run('--new', '--peek');
  assert.match(r.stdout, /new release: v2 \(pre-release\) 2026-02-01/);
  assert.doesNotMatch(r.stdout, /v1|draft|me\/two/);
  assert.match((await run('--new')).stdout, /v2/, '--peek must not mark news as seen');
  assert.equal((await run('--new')).stdout.trim(), 'Nothing new.');
});

test('the first release of an upstream is news', async () => {
  github.pages = [[fork('one')]];
  await run();
  github.pages = [[fork('one', { releases: [release('v1', '2026-01-01T00:00:00Z')] })]];
  assert.deepEqual((await json())[0].news, ['release']);
});

test('deleting the newest release does not make old ones new', async () => {
  const v1 = release('v1', '2026-01-01T00:00:00Z');
  const v2 = release('v2', '2026-02-01T00:00:00Z');
  for (const releases of [[v2, v1], [v1], [v1]]) {
    github.pages = [[fork('one', { releases })]];
    assert.deepEqual((await json())[0].news, []);
  }
});

test('falling further behind is news, catching up is not', async () => {
  github.pages = [[fork('one', { base: 'b' })]];
  const path = '/repos/up/one/compare/main...me:main';
  const news = async (n) => {
    github.rest[path] = compared('behind', n, 0);
    return (await json())[0].news;
  };
  assert.deepEqual(await news(2), []);
  assert.deepEqual(await news(5), ['behind']);
  assert.deepEqual(await news(1), []);
});

test('a failed comparison is never shown as up to date, nor forgotten', async () => {
  github.pages = [[fork('one', { base: 'b' })]];
  const path = '/repos/up/one/compare/main...me:main';
  github.rest[path] = compared('behind', 4, 0);
  await run();
  github.rest[path] = [502, '<html>'];
  assert.match((await run()).stdout, /could not be compared: .*502/);
  github.rest[path] = compared('behind', 4, 0);
  assert.deepEqual((await json())[0].news, []);
  delete github.rest[path];
  assert.match((await run()).stdout, /no shared history/);
});

test('an archived upstream lists forks that outlived it', async () => {
  github.pages = [[fork('one')]];
  await run();
  github.pages = [[fork('one', { isArchived: true, archivedAt: '2026-03-01T00:00:00Z' })]];
  const other = (full_name, stargazers_count, pushed_at, archived = false) =>
    ({ full_name, stargazers_count, pushed_at, archived, html_url: '' });
  github.rest['/repos/up/one/forks'] = [200, [
    other('x/stopped', 99, '2026-02-01T00:00:00Z'),
    other('x/archived', 98, '2026-04-01T00:00:00Z', true),
    other('x/small', 5, '2026-04-01T00:00:00Z'),
    other('x/big', 50, '2026-05-01T00:00:00Z'),
    other('me/one', 40, '2026-05-01T00:00:00Z'),
    other('x/unnoticed', 0, '2026-05-01T00:00:00Z'),
  ]];
  const [r] = await json();
  assert.deepEqual(r.news, ['archived']);
  assert.deepEqual(r.successors.map((s) => s.name), ['x/big', 'x/small']);
  delete github.rest['/repos/up/one/forks'];
  assert.match((await run()).stdout, /could not look for active forks/);
});

test('a missing upstream and empty repositories', async () => {
  github.pages = [[{ ...fork('gone'), parent: null }, fork('empty', { defaultBranchRef: null })]];
  const r = await run();
  assert.equal(r.code, 0);
  assert.match(r.stdout, /me\/gone\n {4}upstream is gone/);
  assert.match(r.stdout, /a repository is empty/);
});

test('partial answers are used, with a warning', async () => {
  github.pages = [[fork('one')]];
  github.errors = [{ message: 'SAML blocked' }];
  const r = await run();
  assert.match(r.stderr, /warning: SAML blocked/);
  assert.match(r.stdout, /up to date/);
});

test('GitHub errors exit with 1 and do not write state', async () => {
  github.fail = [401, { message: 'Bad credentials' }];
  const r = await run();
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Bad credentials/);
  assert.doesNotMatch(r.stderr, /test-token/);
  await assert.rejects(readFile(state));
  github.fail = undefined;
  assert.match((await run('--user', 'nobody')).stderr, /no GitHub user or organization named nobody/);
});

test('an organization has forks, but no pull requests', async () => {
  github.type = 'Organization';
  github.pages = [[fork('one')]];
  github.pulls = null;
  const r = await run('--user', 'some-org');
  assert.equal(r.code, 0);
  assert.match(r.stdout, /me\/one <- up\/one/);
  assert.equal(r.stderr, '');
});

test('an unreadable state file is left alone', async () => {
  state = join(dir, 'notes.txt');
  await writeFile(state, 'my notes');
  const r = await run();
  assert.equal(r.code, 1);
  assert.equal(await readFile(state, 'utf8'), 'my notes');
});

test('usage, version and language', async () => {
  assert.equal((await run('--nope')).code, 2);
  assert.equal((await run('--lang', 'xx')).code, 2);
  assert.match((await run('--help')).stdout, /^Usage/);
  assert.match((await run('--version')).stdout, /^\d+\.\d+\.\d+$/m);
  assert.match((await run('--lang', 'ja')).stdout, /フォークが見つかりません/);
});

test('--discord says hello once, then posts news, and retries news it could not deliver', async () => {
  github.pages = [[fork('one')]];
  await run('--discord');
  assert.match(posted[0].embeds[0].description, /watching the upstreams of 1 fork\./);
  await run('--discord');
  assert.equal(posted.length, 1, 'no news, no message');

  github.pages = [[fork('one', { releases: [release('v1', '2026-01-01T00:00:00Z')] })]];
  discordStatus = 500;
  const failed = await run('--discord');
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /Discord refused the message \(HTTP 500\)/);
  discordStatus = 204;
  assert.equal((await run('--discord')).code, 0);
  assert.match(posted.at(-1).embeds[0].description, /v1/);
  await run('--discord');
  assert.equal(posted.length, 3, 'delivered news is not repeated');
});

const reply = (login, at, extra = {}) => ({ url: `https://example.test/${login}/${at}`, createdAt: at, author: { login }, ...extra });
const review = (login, at, state) => ({ ...reply(login, at), submittedAt: at, state });
const pull = (number, { state = 'OPEN', closedAt = null, comments = [], reviews = [], isPrivate = false, checks = [], ...extra } = {}) => ({
  number, title: `Change ${number}`, url: `https://example.test/pull/${number}`, state, closedAt, author: { login: 'me' },
  repository: { nameWithOwner: 'up/one', isPrivate }, comments: { nodes: comments }, reviews: { nodes: reviews },
  mergeable: 'MERGEABLE', headRefOid: 'head', mergedBy: null,
  commits: { nodes: [{ commit: { statusCheckRollup: checks && { state: 'FAILURE', contexts: { nodes: checks } } } }] }, ...extra,
});
const issue = (number, { state = 'OPEN', closedAt = null, comments = [] } = {}) => ({
  number, title: `Problem ${number}`, url: `https://example.test/issues/${number}`, state, closedAt, author: { login: 'me' },
  repository: { nameWithOwner: 'up/one', isPrivate: false }, comments: { nodes: comments },
});
const soon = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();

test('replies to pull requests are news once, own comments never', async () => {
  const old = reply('boss', '2026-01-01T00:00:00Z');
  github.pulls = [pull(1, { comments: [old] }), pull(2, { state: 'CLOSED', closedAt: '2026-01-01T00:00:00Z' })];
  const first = await run('--discord');
  assert.match(first.stdout, /Your pull requests to others:\n\n {2}up\/one#1 Change 1\n {4}open/);
  assert.doesNotMatch(first.stdout, /#2|new comment/);
  assert.match(posted[0].embeds[0].description, /watching 1 open pull request of yours/);

  github.pulls[0] = pull(1, { comments: [old, reply('me', '2026-01-02T00:00:00Z')] });
  assert.equal((await run('--new', '--peek')).stdout.trim(), 'No forks found.');
  github.pulls[0] = pull(1, {
    comments: [old, reply('me', '2026-01-02T00:00:00Z'), reply('some_one', '2026-01-03T00:00:00Z')],
    reviews: [review('boss', '2026-01-04T00:00:00Z', 'CHANGES_REQUESTED'), { ...review('me', null, 'PENDING') }],
  });
  const second = await run('--new', '--discord');
  assert.match(second.stdout, /^Your pull[\s\S]*\* up\/one#1[\s\S]*new comment by some_one[\s\S]*changes requested by boss/);
  assert.equal(posted.length, 2);
  assert.match(posted[1].embeds[0].description, /^\[new comment by some\\_one\]\(\S+\)\n\[changes requested by boss\]\(\S+\)$/);
  await run('--discord');
  assert.equal(posted.length, 2, 'not repeated');
});

test('merged, closed and reopened pull requests are news; private ones stay out of Discord', async () => {
  github.pulls = [pull(1), pull(2), pull(3, { state: 'CLOSED', closedAt: '2026-01-01T00:00:00Z' }), pull(4, { isPrivate: true })];
  await run();
  github.pulls = [
    pull(1, { state: 'MERGED', closedAt: soon(1) }), pull(2, { state: 'CLOSED', closedAt: soon(1) }), pull(3),
    pull(4, { state: 'MERGED', closedAt: soon(1), isPrivate: true }),
  ];
  const r = await run('--discord');
  assert.match(r.stdout, /#4/);
  assert.deepEqual(posted[0].embeds.map((e) => e.description), ['**merged**', '**closed without merging**', '**reopened**']);
});

test('a pull request opened after the last run is compared with the time of that run', async () => {
  await run();
  github.pulls = [
    pull(1, { state: 'MERGED', closedAt: soon(1), comments: [reply('boss', soon(1))] }),
    pull(2, { comments: [reply('boss', '2026-01-01T00:00:00Z')] }),
  ];
  const { pulls } = JSON.parse((await run('--json')).stdout);
  assert.deepEqual(pulls.map((p) => p.news), [['merged', 'reply'], []]);
});

test('when pull requests cannot be read, forks still work and no reply is lost', async () => {
  github.pulls = [pull(1)];
  await run();
  github.pages = [[fork('one')]];
  github.pulls = null;
  const r = await run();
  assert.equal(r.code, 0);
  assert.match(r.stdout, /me\/one/);
  assert.match(r.stderr, /could not check pull requests and issues: search is down/);
  github.pulls = [pull(1, { comments: [reply('boss', '2026-01-01T00:00:00Z')] })];
  assert.match((await run()).stdout, /new comment by boss/);
});

test('a state file from before pull requests were watched still works', async () => {
  github.pages = [[fork('one')]];
  await run();
  const saved = JSON.parse(await readFile(state, 'utf8'));
  delete saved.pulls;
  await writeFile(state, JSON.stringify(saved));
  github.pulls = [pull(1, { comments: [reply('boss', '2026-01-01T00:00:00Z')] })];
  const r = await run('--discord');
  assert.doesNotMatch(r.stdout, /new comment/);
  assert.deepEqual(posted[0].embeds.map((e) => e.description), ['Now watching 1 open pull request of yours. You will hear about replies, when one is merged or closed, and when one needs your attention.']);
});

test('bots are not replies, and maintainers are pointed out', async () => {
  github.pulls = [pull(1), pull(2)];
  await run();
  const bot = reply('codecov', '2026-01-01T00:00:00Z', { author: { __typename: 'Bot', login: 'codecov' } });
  github.pulls = [pull(1, { comments: [bot] }), pull(2)];
  assert.equal((await run('--new', '--discord')).stdout.trim(), 'No forks found.');
  assert.equal(posted.length, 0);

  github.pulls = [
    // GitHub shows boss as a contributor. Only the review tells that boss can push.
    pull(1, { comments: [bot, reply('passerby', '2026-01-02T00:00:00Z', { authorAssociation: 'NONE' })], reviews: [{ ...review('boss', '2026-01-03T00:00:00Z', 'APPROVED'), authorCanPushToRepository: true }] }),
    pull(2, { comments: [reply('Boss', '2026-01-03T00:00:00Z', { authorAssociation: 'CONTRIBUTOR' }), reply('owner', '2026-01-04T00:00:00Z', { authorAssociation: 'OWNER' })] }),
  ];
  const r = await run('--discord');
  assert.match(r.stdout, /new comment by passerby:/);
  assert.match(r.stdout, /approved by boss \(maintainer\):/);
  assert.match(r.stdout, /new comment by Boss \(maintainer\):/, 'known from the other pull request');
  assert.match(r.stdout, /new comment by owner \(maintainer\):/);
  assert.doesNotMatch(r.stdout + JSON.stringify(posted), /codecov/);
});

test('replies to issues, and closing them, are news', async () => {
  github.issues = [issue(7), issue(8, { state: 'CLOSED', closedAt: '2026-01-01T00:00:00Z' })];
  const first = await run('--discord');
  assert.match(first.stdout, /Issues you opened in repositories of others:\n\n {2}up\/one#7 Problem 7\n {4}open/);
  assert.doesNotMatch(first.stdout, /#8/);
  assert.match(posted[0].embeds[0].description, /^Now watching 1 open issue of yours\./);

  github.issues = [issue(7, { state: 'CLOSED', closedAt: soon(1), comments: [reply('boss', '2026-01-02T00:00:00Z')] })];
  const second = await run('--new', '--discord');
  assert.match(second.stdout, /\* up\/one#7 Problem 7\n {4}closed https/);
  assert.match(posted[1].embeds[0].description, /^\*\*closed\*\*\n\[new comment by boss\]/);
  assert.deepEqual(JSON.parse((await run('--json')).stdout).issues.map((i) => [i.pull, i.news]), [['up/one#7', []]]);
});

test('what needs your attention comes first, and is posted once', async () => {
  github.pages = [[fork('one')]];
  github.pulls = [pull(1), pull(2), pull(3)];
  await run();
  const check = (name, conclusion) => ({ name, conclusion });
  const asked = { ...review('boss', '2026-01-02T00:00:00Z', 'CHANGES_REQUESTED'), authorCanPushToRepository: true, commit: { oid: 'head' } };
  github.pages = [[fork('one', { releases: [release('v1', '2026-01-01T00:00:00Z')] })]];
  github.pulls = [
    pull(1, { checks: [check('stopped', 'CANCELLED'), check('waiting', null), check('fine', 'SUCCESS')] }),
    pull(2, { comments: [reply('boss', '2026-01-02T00:00:00Z')], checks: [check('a', 'FAILURE'), check('b', 'TIMED_OUT'), { context: 'c', state: 'ERROR' }, check('d', 'FAILURE')] }),
    pull(3, { mergeable: 'CONFLICTING', reviews: [asked] }),
  ];
  const r = await run('--discord');
  assert.match(r.stdout, /^Needs your attention:\n\n\* up\/one#2[\s\S]*checks failed: a, b, c \(\+1\)[\s\S]*\* up\/one#3[\s\S]*a maintainer asked for changes\n {4}conflicts with[\s\S]*me\/one <-[\s\S]*Your pull requests to others:\n\n {2}up\/one#1/);
  assert.deepEqual(posted[0].embeds.map((e) => e.title), ['up/one#2 Change 2', 'up/one#3 Change 3', 'up/one']);
  assert.match(posted[0].embeds[0].description, /^\*\*Needs your attention:\*\*\n- checks failed: a, b, c/);

  // GitHub is still working out whether it conflicts: that is not the end of the conflict.
  github.pulls[2] = pull(3, { mergeable: 'UNKNOWN', reviews: [asked] });
  assert.match((await run('--discord')).stdout, /^Needs your attention:/);
  github.pulls[2] = pull(3, { mergeable: 'CONFLICTING', reviews: [asked] });
  await run('--discord');
  assert.equal(posted.length, 1, 'not repeated');

  // Pushed a fix, then broke it again.
  github.pulls = [pull(3, { headRefOid: 'newer', reviews: [asked] })];
  assert.doesNotMatch((await run('--discord')).stdout, /Needs/);
  github.pulls = [pull(3, { headRefOid: 'newer', reviews: [asked], checks: [check('a', 'FAILURE')] })];
  await run('--discord');
  assert.equal(posted.length, 2);
  github.pulls = [pull(3, { state: 'MERGED', closedAt: soon(1), checks: [check('a', 'FAILURE')] })];
  assert.doesNotMatch((await run()).stdout, /Needs|failed/, 'merged ones need nothing');
});

test('a request for changes by someone who cannot merge asks nothing of you', async () => {
  github.pulls = [pull(1, { reviews: [{ ...review('passerby', '2026-01-02T00:00:00Z', 'CHANGES_REQUESTED'), commit: { oid: 'head' } }] })];
  assert.doesNotMatch((await run()).stdout, /Needs/);
});

test('a token that may not read checks is no reason for a warning', async () => {
  github.pulls = [pull(1, { checks: null })];
  github.pullErrors = [
    { path: ['pulls', 'nodes', 0, 'commits', 'nodes', 0, 'commit', 'statusCheckRollup'], message: 'Resource not accessible' },
    { path: ['pulls', 'nodes', 1], message: 'SAML blocked' },
  ];
  const r = await run();
  assert.match(r.stdout, /up\/one#1/);
  assert.equal(r.stderr.trim(), 'fork-lookout: warning: SAML blocked');
});
