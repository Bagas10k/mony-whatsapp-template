const test = require('node:test');
const assert = require('node:assert/strict');
const { classify } = require('./intent');
const { ownerChat } = require('./agent');

test('classifier cannot invent links or route an external action', async () => {
  const u = 'https://www.instagram.com/reel/abc/';
  const answer = async () => JSON.stringify({ action: 'download', value: u });
  assert.equal(await classify('Unduhin', '', answer), null);
  assert.deepEqual(await classify('Unduhin yang tadi', u, answer), { action: 'download', value: u });
  assert.equal(await classify('Tolong posting', '', async () => '{"action":"status","value":"Hai"}'), null);
});

test('verified owner natural request dispatches an actual capability', async () => {
  const owner = '628123456789';
  const sent = [];
  const handle = ownerChat({ ownerNumber: owner, active: () => true, wait: async () => {}, delay: () => ({ read: 0, typing: 0 }),
    analyze: async () => '{"action":"news","value":"teknologi"}',
    run: async () => assert.fail('must route to capability, not generic chat'),
    extras: { news: async topic => `Berita ${topic}` },
    client: { info: { wid: { _serialized: '65555555@c.us' } }, sendMessage: async (target, text) => { sent.push([target, text]); return { id: { _serialized: 'sent' } }; } }
  });
  const msg = { type: 'chat', body: 'Ada kabar teknologi terbaru? Carikan ya', getChat: async () => null };
  await handle({ ...msg, from: '62877777777@c.us', id: { _serialized: 'a' } });
  await handle({ ...msg, from: `${owner}@c.us`, id: { _serialized: 'b' } });
  assert.deepEqual(sent, [[`${owner}@c.us`, 'Berita teknologi']]);
});

test('kalimat pengingat harian WIB dari pemilik tidak perlu classifier', async () => {
  const requests = [];
  const owner = '65555555@c.us';
  const handle = ownerChat({ active: () => true, wait: async () => {}, delay: () => ({ read: 0, typing: 0 }),
    analyze: async () => assert.fail('tidak perlu model'),
    run: async () => assert.fail('bukan chat umum'),
    reminder: input => { requests.push(input); return 'Terjadwal'; },
    client: { info: { wid: { _serialized: owner } }, sendMessage: async () => ({ id: { _serialized: 'sent' } }) }
  });
  await handle({ fromMe: true, to: owner, type: 'chat', body: 'Ingatkan saya setiap hari jam 07:00 WIB untuk cek agenda', id: { _serialized: 'daily' } });
  assert.deepEqual(requests, ['daily 07:00 cek agenda']);
});
