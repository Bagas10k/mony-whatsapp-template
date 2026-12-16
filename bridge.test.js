const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bridge, timing, validate, startTyping, sendTypingReply } = require('./bridge');

const number = '628123456789';
function fixture({ allow = [number], block = false, active = () => true, sendAck, resolveLid, now } = {}) {
  const calls = [];
  const chat = { sendStateTyping: async () => calls.push('typing'), clearState: async () => calls.push('clear') };
  const client = {
    getContactLidAndPhone: resolveLid || (async () => [{ pn: `${number}@c.us` }]),
    sendSeen: async id => calls.push(['seen', id]),
    getNumberId: async n => n === number ? { _serialized: `${n}@c.us` } : null,
    sendMessage: async (id, body, opts) => {
      calls.push(['send', id, body, opts]);
      return { id: { _serialized: 'test-id' }, ack: sendAck };
    }
  };
  const ask = async input => { calls.push(['ask', input.map(m => m.content)]); return 'Halo kembali'; };
  const app = bridge({ client, ask, settings: { allowed: allow, blockPhrases: ['STOP CHAT'], blockContacts: block },
    wait: async ms => calls.push(ms), delay: () => ({ read: 15, typing: 30 }), active, now });
  const msg = { from: '123456789@lid', type: 'chat', body: 'Halo', id: { _serialized: 'msg1' }, getChat: async () => chat,
    getContact: async () => ({ block: async () => { calls.push('blocked'); return true; } }) };
  return { ...app, msg, calls };
}

test('balas setelah baca dan typing, dedupe, simpan konteks dalam satu chat', async () => {
  const f = fixture();
  const first = f.ingest(f.msg);
  assert.equal(f.ingest(f.msg), undefined);
  await first;
  assert.deepEqual(f.calls.slice(0, 4), [15, ['seen', f.msg.from], 'typing', ['ask', ['Halo']]]);
  assert.deepEqual(f.calls.slice(-2), [
    ['send', f.msg.from, 'Halo kembali', { sendSeen: false, waitUntilMsgSent: true, parseVCards: false, linkPreview: false }], 'clear']);
  await f.ingest({ ...f.msg, id: { _serialized: 'msg2' }, body: 'Apa kabar?' });
  assert.deepEqual(f.calls.filter(call => call[0] === 'ask').at(-1), ['ask', ['Halo', 'Halo kembali', 'Apa kabar?']]);
});

test('fail closed: non-allowlist, pesan sendiri dan grup diabaikan', async () => {
  const f = fixture();
  assert.equal(f.ingest({ ...f.msg, from: '12345@g.us' }), undefined);
  assert.equal(f.ingest({ ...f.msg, fromMe: true }), undefined);
  for (let index = 0; index < 12; index++) {
    assert.equal(f.ingest({ ...f.msg, from: '12025550100@c.us', id: { _serialized: `ignored${index}` } }), undefined);
  }
  assert.deepEqual(f.calls, []);
  await f.ingest({ ...f.msg, from: `${number}@c.us` });
  assert.equal(f.calls.filter(call => call[0] === 'send').length, 1);
  assert.equal(fixture({ allow: [] }).ingest(f.msg), undefined);
});

test('resolusi LID berbagi lookup tanpa menahan pesan dari nomor yang diizinkan', async () => {
  const { promise, resolve } = Promise.withResolvers();
  let lookups = 0;
  const f = fixture({ resolveLid: () => { lookups++; return promise; } });
  const first = f.ingest(f.msg);
  assert.equal(f.ingest(f.msg), undefined);
  const second = f.ingest({ ...f.msg, id: { _serialized: 'second' } });
  await f.ingest({ ...f.msg, from: `${number}@c.us`, id: { _serialized: 'allowed' } });
  resolve([{ pn: '12025550100@c.us' }]);
  await Promise.all([first, second]);
  assert.equal(lookups, 1);
  assert.equal(f.calls.filter(call => call[0] === 'send').length, 1);
});

test('aturan frasa bisa menolak saja atau blokir kontak', async () => {
  const silent = fixture();
  await silent.ingest({ ...silent.msg, body: `${'x'.repeat(4000)}  Stop  CHAT sekarang` });
  assert.deepEqual(silent.calls, []);
  const f = fixture({ block: true });
  await f.ingest({ ...f.msg, body: 'Stop chat' });
  await f.ingest({ ...f.msg, id: { _serialized: 'different' } });
  assert.deepEqual(f.calls, ['blocked']);
});

test('kirim nomor dan Status hanya dari perintah lokal; validasi nomor/status', async () => {
  let time = 0;
  const f = fixture({ now: () => time });
  assert.equal(await f.command(`send +${number} Salam`), 'ID WhatsApp: test-id');
  await assert.rejects(f.command('status Terlalu cepat'), /15 detik/);
  time += 15000;
  assert.equal(await f.command('status Sedang istirahat'), 'ID WhatsApp: test-id');
  assert.deepEqual(f.calls.map(row => row.slice(0, 3)), [['send', `${number}@c.us`, 'Salam'], ['send', 'status@broadcast', 'Sedang istirahat']]);
  await assert.rejects(f.command('send 08123456789 Halo'), /Format/);
  time += 15000;
  await assert.rejects(f.command('send +12025550101 Halo'), /tidak terdaftar/);
  await assert.rejects(f.command('status'), /700/);
  await assert.rejects(f.command(`status ${'x'.repeat(701)}`), /700/);
  await assert.rejects(fixture({ active: () => false }).command('status tidak boleh'), /Belum terhubung/);
});

test('kirim foto dalam bentuk media dan tolak file yang bukan gambar', async () => {
  const f = fixture();
  await assert.rejects(f.deliver('status', { image: { data: 'SGVsbG8=' } }), /Foto harus/);
  assert.equal(await f.deliver('send', { number, text: 'Foto uji', image: { data: 'iVBORw0KGgo=' } }), 'ID WhatsApp: test-id');
  assert.equal(f.calls[0][2].mimetype, 'image/png');
  assert.equal(f.calls[0][3].caption, 'Foto uji');
  await assert.rejects(f.deliver('status', { text: 'Terlalu cepat' }), /15 detik/);
});

test('pengiriman gagal tidak menambah riwayat dan antrean tetap berjalan', async () => {
  const f = fixture({ sendAck: -1 });
  await assert.rejects(f.ingest(f.msg), /pengiriman gagal/);
  await assert.rejects(f.ingest({ ...f.msg, id: { _serialized: 'next' }, body: 'Lanjut' }), /pengiriman gagal/);
  assert.deepEqual(f.calls.filter(call => call[0] === 'ask'), [['ask', ['Halo']], ['ask', ['Lanjut']]]);
  assert.equal(f.calls.filter(call => call === 'clear').length, 2);
  await assert.rejects(f.command(`send +${number} Halo`), /pengiriman gagal/);
});

test('typing mengikuti panjang balasan, ada variasi dan batas maksimum', () => {
  const min = a => a, max = (_, b) => b - 1;
  assert.ok(timing('a'.repeat(100), min).typing > timing('a', min).typing);
  assert.ok(timing('a'.repeat(100), max).typing > timing('a'.repeat(100), min).typing);
  assert.equal(timing('a'.repeat(3500), max).typing, 1800);
  assert.equal(timing('a', max).read, 350);
  assert.throws(() => validate({ allowed: ['*'], blockPhrases: [], blockContacts: false }));
});

test('waktu menyiapkan jawaban mengurangi jeda mengetik sebelum kirim', async () => {
  let now = 0;
  const calls = [];
  const msg = { getChat: async () => ({ sendStateTyping: async () => calls.push('typing'), clearState: async () => calls.push('clear') }) };
  const active = () => true;
  const presence = await startTyping(msg, active, true, () => now);
  const args = { msg, active, presence, text: 'Halo', target: 'contact', delay: () => ({ typing: 500 }),
    wait: async ms => calls.push(ms), client: { sendMessage: async () => { calls.push('send'); return { id: { _serialized: 'test-id' } }; } } };
  now = 400;
  await sendTypingReply(args);
  now = 600;
  await sendTypingReply(args);
  await presence.clear();
  assert.deepEqual(calls, ['typing', 100, 'send', 'send', 'clear']);
});
