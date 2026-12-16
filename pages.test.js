const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { createServer } = require('node:http');
const { ownerChat } = require('./agent');

test('verified owner gets private escaped preview, never a link', async () => {
  const { pageStore } = require('./pages');
  const dir = await mkdtemp(join(tmpdir(), 'mony-pages-'));
  try {
    const pages = pageStore({ file: join(dir, 'pages.json') });
    const owner = '5551234567@c.us';
    const sent = [];
    const handle = ownerChat({ pages, active: () => true, wait: async () => {}, delay: () => ({ read: 0, typing: 0 }),
      analyze: async () => JSON.stringify({ action: 'page', value: 'Synthetic agenda | <script>alert(1)</script>' }),
      client: { info: { wid: { _serialized: owner } }, sendMessage: async (_, value) => { sent.push(value); return { id: { _serialized: 'preview' } }; } }
    });
    const msg = { fromMe: true, type: 'chat', to: owner, body: 'Bikinkan halaman agenda', id: { _serialized: '1' } };
    await handle({ ...msg, to: '5551234568@c.us' });
    assert.equal(pages.latest(`self:${owner}`), undefined);
    await handle(msg);
    assert.equal(sent.length, 1);
    const html = Buffer.from(sent[0].data, 'base64').toString();
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<script/i);
    assert.equal(html, pages.latest(`self:${owner}`).html);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('local publisher serves exact approved version, expires and revokes', async t => {
  const { pageStore, localPublisher } = require('./pages');
  const dir = await mkdtemp(join(tmpdir(), 'mony-pages-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let time = 1000;
  const options = { file: join(dir, 'pages.json'), now: () => time };
  const first = pageStore(options);
  const old = first.draft('owner-a', 'Agenda | Old');
  const current = first.draft('owner-a', 'Agenda | Current');
  assert.notEqual(old.version, current.version);
  const store = pageStore(options);
  const publisher = localPublisher(store);
  const server = createServer(publisher.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/pages/${current.version}`)).status, 404);
  assert.throws(() => publisher.publish('owner-a', old.version), /versi/i);
  assert.throws(() => publisher.publish('owner-b', current.version), /versi/i);
  const page = publisher.publish('owner-a', current.version, 2000);
  const res = await fetch(base + page.path);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(await res.text(), current.html);
  assert.equal(await publisher.verify(base, page.path, current.html), true);
  assert.equal(await publisher.verify(base, page.path, old.html), false);
  assert.equal(publisher.revoke('owner-b', page.path), false);
  assert.equal(publisher.revoke('owner-a', page.path), true);
  assert.equal((await fetch(base + page.path)).status, 404);
  const expires = publisher.publish('owner-a', current.version, 2000);
  time += 2000;
  assert.equal((await fetch(base + expires.path)).status, 404);
});
