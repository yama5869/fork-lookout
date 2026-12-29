import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { listRepos, parseRepos } from '../src/watch.js';

const BIN = fileURLToPath(new URL('../bin/fork-lookout.js', import.meta.url));
const release = (tagName, publishedAt) => ({ tagName, publishedAt, isPrerelease: false, isDraft: false, url: `https://example.test/${tagName}` });
const repo = (nameWithOwner, { releases = [], ...extra } = {}) => ({
  nameWithOwner, url: `https://github.com/${nameWithOwner}`, isPrivate: false, isArchived: false, archivedAt: null, releases: { nodes: releases }, ...extra,
});
const V1 = release('v1', '2026-01-01T00:00:00Z');
const V2 = release('v2', '2026-02-01T00:00:00Z');

let server, url, dir, state, repos, errorType, down, posted;

/** Answers like GitHub: null and an error for each repository that is missing. */
function answer(variables) {
  if (down) return { errors: [{ message: 'repositories are down' }] };
  const data = {};
  const errors = [];
  for (let i = 0; `owner${i}` in variables; i++) {
    const name = `${variables[`owner${i}`]}/${variables[`name${i}`]}`;
    data[`r${i}`] = repos[name.toLowerCase()] ?? null;
    if (!data[`r${i}`]) errors.push({ type: errorType, path: [`r${i}`], message: `no ${name}` });
  }
  return errors.length ? { data, errors } : { data };
}

before(async () => {
  server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const send = (status, value) => res.writeHead(status).end(value && JSON.stringify(value));
    if (req.url.startsWith('/api/webhooks/')) {
      posted.push(JSON.parse(body));
      return send(204);
    }
    if (req.url !== '/graphql') return send(200, [{ full_name: 'x/heir', stargazers_count: 7, pushed_at: '2026-05-01T00:00:00Z', html_url: 'https://github.com/x/heir' }]);
    const { variables } = JSON.parse(body);
    if ('owner0' in variables) return send(200, answer(variables));
    if (variables.pulls) return send(200, { data: { pulls: { nodes: [] }, issues: { nodes: [] } } });
    send(200, { data: { owner: { repositories: { nodes: [], pageInfo: { hasNextPage: false } } } } });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fork lookout watch '));
  state = join(dir, 'state.json');
  repos = { 'some/tool': repo('some/tool', { releases: [V1] }) };
  errorType = 'NOT_FOUND';
  down = false;
  posted = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function run(...args) {
  return new Promise((done) => {
    execFile(process.execPath, [BIN, '--lang', 'en', '--state', state, ...args], {
      env: { ...process.env, GH_TOKEN: 'test-token', GITHUB_API_URL: url, GITHUB_GRAPHQL_URL: `${url}/graphql`, DISCORD_WEBHOOK_URL: `${url}/api/webhooks/1/x` },
    }, (err, stdout, stderr) => done({ code: err?.code ?? 0, stdout, stderr }));
  });
}

test('names and URLs are accepted, once each, and anything else is refused', () => {
  assert.deepEqual(parseRepos(['a/b', 'https://github.com/c/d.git\n A/B, e/f.js/', '']), ['a/b', 'c/d', 'e/f.js']);
  assert.deepEqual(parseRepos(), []);
  for (const bad of ['tool', 'a/b/c', '- a/b', 'https://evil.test/a/b', 'a/b"){x}']) {
    assert.throws(() => parseRepos([bad]), /--watch needs owner\/name/);
  }
});

test('many repositories are asked for in several requests', async () => {
  const sizes = [];
  const client = { graphql: async (_, variables) => {
    sizes.push(Object.keys(variables).length / 2);
    return { data: Object.fromEntries(Array.from({ length: sizes.at(-1) }, (_, i) => [`r${i}`, repo(`${variables[`owner${i}`]}/${variables[`name${i}`]}`)])) };
  } };
  const names = Array.from({ length: 60 }, (_, i) => `o/r${i}`);
  const { found } = await listRepos(client, names);
  assert.deepEqual(sizes, [25, 25, 10]);
  assert.deepEqual(found.map((f) => f.node.nameWithOwner), names);
});

test('a new release is news once, after a first run that says hello', async () => {
  const first = await run('--discord', '--watch', 'Some/Tool');
  assert.match(first.stdout, /^Repositories you watch:\n\n {2}some\/tool\n {4}latest release: v1/);
  assert.match(posted[0].embeds[0].description, /^Now also watching some\/tool\./);

  repos['some/tool'] = repo('some/tool', { releases: [V2, V1] });
  const second = await run('--new', '--discord', '--watch', 'some/tool');
  assert.match(second.stdout, /\* some\/tool\n {4}new release: v2/);
  assert.doesNotMatch(second.stdout, /v1/);
  assert.equal(posted[1].embeds[0].title, 'some/tool');
  assert.equal(posted[1].embeds[0].description, '**new release**: [v2](https://example.test/v2)');

  repos['some/tool'] = repo('some/tool', { releases: [V1] });
  assert.equal((await run('--new', '--discord', '--watch', 'some/tool')).stdout.trim(), 'No forks found.');
  assert.equal(posted.length, 2, 'not repeated, also when the release is deleted');
});

test('archived, renamed and deleted repositories', async () => {
  await run('--watch', 'some/tool');
  repos['some/tool'] = repo('some/renamed', { releases: [V1], isArchived: true, archivedAt: '2026-03-01T00:00:00Z' });
  const archived = await run('--discord', '--watch', 'some/tool');
  assert.match(archived.stdout, /\* some\/renamed[\s\S]*archived[\s\S]*x\/heir \(7 stars/);
  assert.match(posted[0].embeds[0].description, /archived[\s\S]*x\/heir/);

  delete repos['some/tool'];
  assert.match((await run('--discord', '--watch', 'some/tool')).stdout, /\* some\/tool\n {4}gone/);
  assert.match(posted[1].embeds[0].description, /gone/);
  await run('--discord', '--watch', 'some/tool');
  assert.equal(posted.length, 2, 'not repeated');
});

test('private repositories stay out of Discord, also once they are gone', async () => {
  repos['some/tool'] = repo('some/tool', { isPrivate: true });
  await run('--discord', '--watch', 'some/tool');
  repos['some/tool'] = repo('some/tool', { isPrivate: true, releases: [V2] });
  assert.match((await run('--discord', '--watch', 'some/tool')).stdout, /v2/);
  delete repos['some/tool'];
  assert.match((await run('--discord', '--watch', 'some/tool')).stdout, /gone/);
  assert.deepEqual(posted, []);
});

test('a typo is pointed out, and does not hide the others', async () => {
  const r = await run('--discord', '--watch', 'some/tol some/tool');
  assert.equal(r.code, 0);
  assert.match(r.stderr, /no repository some\/tol,/);
  assert.match(r.stdout, /some\/tool/);
  assert.doesNotMatch(JSON.stringify(posted), /some\/tol\b/);
  assert.equal((await run('--watch', 'tool')).code, 2);
});

test('when GitHub does not answer, nothing is reported as gone and no release is lost', async () => {
  await run('--watch', 'some/tool');
  down = true;
  const r = await run('--watch', 'some/tool');
  assert.equal(r.code, 0);
  assert.match(r.stderr, /could not check watched repositories: repositories are down/);
  down = false;
  delete repos['some/tool'];
  errorType = 'FORBIDDEN';
  const blocked = await run('--watch', 'some/tool');
  assert.match(blocked.stderr, /could not check some\/tool: no some\/tool/);
  assert.doesNotMatch(blocked.stdout, /gone/);
  repos['some/tool'] = repo('some/tool', { releases: [V2, V1] });
  assert.match((await run('--watch', 'some/tool')).stdout, /new release: v2/);
});

test('--json lists them, and an older state file still works', async () => {
  await writeFile(state, JSON.stringify({ version: 1, forks: {}, pulls: {} }));
  const out = JSON.parse((await run('--json', '--watch', 'some/tool')).stdout);
  assert.deepEqual(out.repos.map((r) => [r.repo, r.latestRelease.tag, r.news]), [['some/tool', 'v1', []]]);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(state, 'utf8')).repos), ['some/tool']);
  assert.deepEqual(JSON.parse((await run('--json', '--watch=')).stdout).repos, []);
});
