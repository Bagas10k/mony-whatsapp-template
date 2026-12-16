const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { createServer } = require('node:http');
const { ownerChat } = require('./agent');
const { pageStore, localPublisher } = require('./pages');

const owner = '5551234567@c.us';

test('owner can approve only a delivered current preview, then revoke the verified URL', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mony-page-chat-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pages = pageStore({ file: join(dir, 'pages.json') });
  const local = localPublisher(pages);
  const server = createServer(local.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let id = 0;
  let failVerify = false;
  const sent = [];
  let lastPath;
  const handle = ownerChat({ pages, pageHosting: { origin, ...local, publish: (...args) => {
    const result = local.publish(...args);
    lastPath = result.path;
    return result;
  }, verify: (...args) => !failVerify && local.verify(...args) },
    active: () => true, wait: async () => {}, delay: () => ({ read: 0, typing: 0 }),
    run: async () => assert.fail('publication must not route to generic Hermes'),
    analyze: async () => '{"action":"page","value":"Synthetic agenda | First item"}',
    client: { info: { wid: { _serialized: owner } }, sendMessage: async (_, value, options) => {
      const outgoing = `out-${++id}`;
      sent.push({ outgoing, value, options });
      return { id: { _serialized: outgoing } };
    } }
  });
  const message = (body, quote, extra) => ({ fromMe: true, to: owner, type: 'chat', body, id: { _serialized: `in-${++id}` },
    ...(quote && { hasQuotedMsg: true, getQuotedMessage: async () => ({ id: { _serialized: quote } }) }), ...extra });
  await handle(message('Bikinkan halaman agenda'));
  const old = sent.at(-1).outgoing;
  await handle(message('Bikinkan halaman agenda baru'));
  const current = sent.at(-1).outgoing;
  assert.match(sent.at(-1).options?.caption ?? '', /Synthetic agenda[\s\S]*First item[\s\S]*siapa pun[\s\S]*24 jam[\s\S]*Terbitkan halaman itu/i);
  await handle(message('Terbitkan halaman itu', old));
  assert.match(sent.at(-1).value, /pratinjau terbaru/i);
  await handle(message('Terbitkan halaman itu'));
  assert.match(sent.at(-1).value, /pratinjau terbaru/i);
  const count = sent.length;
  await handle(message('Terbitkan halaman itu', current, { to: '5551234568@c.us' }));
  assert.equal(sent.length, count);
  failVerify = true;
  await handle(message('Terbitkan halaman itu', current));
  assert.match(sent.at(-1).value, /pratinjau HTML/i);
  assert.doesNotMatch(sent.at(-1).value, /http/);
  assert.equal((await fetch(origin + lastPath)).status, 404);
  failVerify = false;
  await handle(message('Terbitkan halaman itu', current));
  const url = sent.at(-1).value.match(/http:\/\/\S+/)[0];
  assert.match(sent.at(-1).value, /Berlaku sampai: .+ WIB/);
  assert.ok(sent.at(-1).value.includes(`Cabut link ${url}`));
  const res = await fetch(url);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), pages.latest(`self:${owner}`).html);
  failVerify = true;
  await handle(message('Terbitkan halaman itu', current));
  assert.doesNotMatch(sent.at(-1).value, /http/);
  assert.equal((await fetch(url)).status, 200, 'temporary verification failure must not revoke a previously shared link');
  await handle(message(`Cabut link ${url}`));
  assert.match(sent.at(-1).value, /dicabut/i);
  assert.equal((await fetch(url)).status, 404);
});
