const test = require('node:test');
const assert = require('node:assert/strict');
const { videoUrl, listPage, news } = require('./owner-extras');
const { ownerChat } = require('./agent');

test('social links only, strip tracking; HTML output escapes input', () => {
  assert.equal(videoUrl('https://www.instagram.com/reel/abc/?tracking=1'), 'https://www.instagram.com/reel/abc/');
  assert.equal(videoUrl('https://vm.tiktok.com/test/'), 'https://vm.tiktok.com/test/');
  assert.throws(() => videoUrl('https://www.tiktok.com@127.0.0.1/video/1'));
  assert.throws(() => videoUrl('https://www.instagram.com/accounts/login/'));
  const page = listPage('Agenda | <script>alert(1)</script>');
  assert.equal(page.mimetype, 'text/html');
  assert.match(Buffer.from(page.data, 'base64').toString(), /<li>&lt;script&gt;/);
});

test('news extracts real titles only from supplied feed format', async () => {
  const result = await news('AI', async url => {
    assert.equal(url.hostname, 'news.google.com');
    assert.equal(url.searchParams.get('q'), 'AI');
    return new Response('<rss><item><title>A &amp; B</title><link>https://news.google.com/rss/articles/a</link></item></rss>');
  });
  assert.match(result, /A & B/);
});

test('external owner has a durable session, and another sender cannot reuse it or run owner commands', async () => {
  const number = '628123456789';
  let rows = [];
  const calls = [];
  const client = {
    info: { wid: { _serialized: '6555555@c.us' } },
    getContactLidAndPhone: async () => [{ pn: `${number}@c.us` }],
    sendSeen: async target => calls.push(['seen', target]),
    sendMessage: async (target, data) => { calls.push(['send', target, data]); return { id: { _serialized: 'sent' } }; }
  };
  const options = { client, ownerNumber: number, active: () => true, analyze: async () => '{"action":"chat","value":""}',
    sessionStore: { load: () => rows, save: value => { rows = value; } },
    deliver: async () => assert.fail('external sender must not post status'),
    run: async (prompt, previous) => { calls.push(['model', prompt, previous]); return { text: 'OK', session: 'my-session' }; },
    delay: () => ({ read: 0, typing: 0 }), wait: async () => {} };
  const msg = { fromMe: false, from: `${number}@c.us`, type: 'chat', getChat: async () => null };
  const send = (handle, id, body, from = msg.from) => handle({ ...msg, from, id: { _serialized: id }, body });
  await send(ownerChat(options), '1', 'Halo');
  const handle = ownerChat(options);
  await send(handle, '2', 'lanjut', '123456@lid');
  await send(handle, '3', 'tidak berhak', '99999999@c.us');
  await send(handle, '4', 'mony /status tidak boleh');
  await send(handle, '5', 'mony /reset');
  assert.deepEqual(calls.filter(row => row[0] === 'model'), [['model', 'Halo', undefined], ['model', 'lanjut', 'my-session']]);
  assert.deepEqual(rows, []);
});
