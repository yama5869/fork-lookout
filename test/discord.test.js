import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { checkWebhookUrl, discordMessages, sendToDiscord } from '../src/discord.js';

const base = {
  fork: 'me/one', private: false, upstream: 'up/one', archived: false,
  status: 'behind', behind: 3, ahead: 0, newReleases: [], news: [],
};
const release = (tag) => ({ tag, publishedAt: '2026-02-01T00:00:00Z', prerelease: false, url: `https://example.test/${tag}` });
const released = (n, extra = {}) => ({ ...base, fork: `me/${n}`, upstream: `up/${n}`, news: ['release'], newReleases: [release('v2')], ...extra });

test('posts releases, and stays silent about commits alone and private forks', () => {
  const messages = discordMessages([
    released('a'),
    { ...base, news: ['behind'] },
    { ...base },
    released('secret', { private: true }),
  ]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].embeds.length, 1);
  assert.equal(messages[0].embeds[0].title, 'up/a');
  assert.match(messages[0].embeds[0].description, /\[v2\]\(https:\/\/example\.test\/v2\)\nme\/a: 3 commits behind/);
  assert.deepEqual(discordMessages([{ ...base, news: ['behind'] }]), []);
});

test('an archived upstream comes with the forks that outlived it', () => {
  const successors = [{ name: 'x/my_fork', stars: 5, pushedAt: '2026-05-01T00:00:00Z', url: 'https://github.com/x/my_fork' }];
  const [m] = discordMessages([{ ...base, archived: true, news: ['archived'], successors }]);
  assert.match(m.embeds[0].description, /archived[\s\S]*\[x\/my\\_fork \\\(5 stars, last push 2026-05-01\\\)\]\(https:\/\/github\.com\/x\/my_fork\)/);
  const [gone] = discordMessages([{ fork: 'me/one', private: false, upstream: null, news: ['unavailable'] }]);
  assert.match(gone.embeds[0].description, /gone/);
});

test('names cannot inject formatting', () => {
  const [m] = discordMessages([released('a', { newReleases: [release('v1](https://evil.test)')] })]);
  assert.match(m.embeds[0].description, /\[v1\\\]\\\(https:\/\/evil\.test\\\)\]\(/);
});

test('long news is split to fit what Discord accepts', () => {
  const many = Array.from({ length: 25 }, (_, i) =>
    released(i, { newReleases: Array.from({ length: 10 }, (_, j) => release(`${'v'.repeat(200)}${j}`)) }));
  const messages = discordMessages(many);
  assert.equal(messages.flatMap((m) => m.embeds).length, 25);
  for (const { embeds } of messages) {
    assert.ok(embeds.length > 0 && embeds.length <= 10);
    assert.ok(embeds.reduce((n, e) => n + e.title.length + e.description.length, 0) <= 6000);
    for (const e of embeds) assert.match(e.description, /3 commits behind$/);
  }
  assert.deepEqual(discordMessages(Array.from({ length: 25 }, (_, i) => released(i))).map((m) => m.embeds.length), [10, 10, 5]);
});

test('the webhook URL is checked, and never repeated in errors', () => {
  for (const good of ['https://discord.com/api/webhooks/1/abc', 'https://ptb.discord.com/api/webhooks/1/abc', 'https://discordapp.com/api/webhooks/1/abc']) {
    assert.equal(checkWebhookUrl(good).href, good);
  }
  for (const bad of ['secret-abc', 'https://discord.com.evil.test/api/webhooks/1/secret-abc', 'http://discord.com/api/webhooks/1/secret-abc', 'https://discord.com/channels/1/secret-abc']) {
    assert.throws(() => checkWebhookUrl(bad), (e) => !e.message.includes('secret-abc'));
  }
});

test('waits when told to slow down, and reports a refusal without the URL', async () => {
  const answers = [[429, { retry_after: 0.05 }], [204], [404, { message: 'Unknown Webhook' }]];
  const bodies = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    bodies.push(JSON.parse(body));
    const [status, json] = answers.shift();
    res.writeHead(status).end(json && JSON.stringify(json));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}/api/webhooks/1/secret-abc`;
  try {
    await sendToDiscord(url, [{ embeds: [{ title: 'x' }] }]);
    assert.equal(bodies.length, 2);
    assert.deepEqual(bodies[1].allowed_mentions, { parse: [] });
    await assert.rejects(sendToDiscord(url, [{ embeds: [] }]), (e) => /HTTP 404/.test(e.message) && !e.message.includes('secret-abc'));
  } finally {
    server.close();
  }
});
