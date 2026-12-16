const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { Readable } = require('node:stream');
const { guardOutgoing } = require('./outgoing');
const { reminders } = require('./reminders');
const { downloadAttachment } = require('./media');
const { readDocument, summarizeChat } = require('./manager');
const { followChats } = require('./follow');
const { proactiveDelivery } = require('./proactive');

test('event pesan sendiri dari bridge tidak bisa memicu perintah', async () => {
  const client = { sendMessage: async (_, body) => {
    assert.equal(isOutgoing({ body }), true);
    return { id: { _serialized: 'sent' } };
  } };
  const isOutgoing = guardOutgoing(client);
  assert.equal(isOutgoing({ body: 'mony /send' }), false);
  await client.sendMessage('123456789@c.us', 'mony /send');
  assert.equal(isOutgoing({ id: { _serialized: 'sent' }, body: 'teks lain' }), true);
});

test('pengingat yang gagal dikonfirmasi tidak diulang setelah restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mony-test-'));
  try {
    let time = 0;
    let count = 0;
    const options = { file: join(directory, 'reminders.json'), owner: () => '123456789@c.us', active: () => true,
      now: () => time, send: async () => { count++; throw new Error('koneksi putus'); } };
    const first = reminders(options);
    first.command('1 Cek agenda');
    await first.tick();
    assert.equal(count, 0);
    time = 60000;
    await assert.rejects(first.tick(), /koneksi putus/);
    const restarted = reminders(options);
    await restarted.tick();
    assert.match(restarted.command('list'), /belum dikonfirmasi/);
    assert.equal(count, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('pengingat harian WIB berulang setelah restart tanpa mengulang kiriman gagal', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mony-test-'));
  try {
    let time = Date.parse('2026-12-12T23:50:00Z');
    const owner = '123456789@c.us';
    const sent = [];
    const options = { file: join(directory, 'reminders.json'), owner: () => owner, active: () => true,
      now: () => time, send: async (...args) => { sent.push(args); if (sent.length === 1) throw new Error('putus'); } };
    const first = reminders(options);
    const id = first.command('daily 07:00 Sarapan').match(/\b[0-9a-f]{8}\b/)[0];
    assert.throws(() => first.command('daily 24:00 Sarapan'));
    assert.throws(() => first.command(`cancel ${id}`, '987654321@c.us'));
    await first.tick();
    assert.equal(sent.length, 0);
    time = Date.parse('2026-12-13T00:00:00Z');
    await assert.rejects(first.tick(), /putus/);
    const restarted = reminders(options);
    await restarted.tick();
    assert.equal(sent.length, 1);
    time = Date.parse('2026-12-15T03:00:00Z');
    await restarted.tick();
    assert.equal(sent.length, 1, 'jadwal lama yang terlewat tidak dikirim bertumpuk');
    time = Date.parse('2026-12-16T00:00:00Z');
    await restarted.tick();
    assert.deepEqual(sent, [[owner, 'Pengingat: Sarapan'], [owner, 'Pengingat: Sarapan']]);
    assert.match(restarted.command('list'), /harian 07:00 WIB/);
    restarted.command(`cancel ${id}`);
    assert.equal(restarted.command('list'), 'Belum ada pengingat.');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('lampiran teks dibaca dan ringkasan hanya memakai chat pilihan', async () => {
  const media = await downloadAttachment({ type: 'document', downloadMediaStream: async () => ({ mimetype: 'text/plain', stream: Readable.from([Buffer.from('Catatan harian')]) }) });
  assert.equal(await readDocument(media), 'Catatan harian');
  const client = {
    getNumberId: async number => ({ _serialized: `${number}@c.us` }),
    getChatById: async id => {
      assert.equal(id, '628123456789@c.us');
      return { fetchMessages: async ({ limit }) => {
        assert.equal(limit, 5);
        return [{ type: 'chat', body: 'Jadwal besok' }, { type: 'document', body: 'Lampiran' }];
      } };
    }
  };
  const summary = await summarizeChat(client, '+628123456789 5', async ([message]) => {
    assert.match(message.content, /Jadwal besok/);
    assert.doesNotMatch(message.content, /Lampiran/);
    return 'Ringkasan';
  });
  assert.equal(summary, 'Ringkasan');
});

test('kontak dan kumpulan notifikasi bertahan setelah restart, tanpa duplikasi batch', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mony-test-'));
  try {
    let time = 0;
    const sent = [];
    const owner = '628111111111@c.us';
    const number = '628123456789';
    const options = { file: join(directory, 'follow.json'), active: () => true, now: () => time,
      notify: async (target, text) => sent.push([target, text]), client: {
        info: { wid: { _serialized: owner } }, getNumberId: async () => ({ _serialized: `${number}@c.us` }),
        getContactLidAndPhone: async () => [{ lid: '123456789@lid' }]
      } };
    const before = followChats(options);
    await before.command(`add +${number}`);
    const message = id => ({ from: '123456789@lid', id: { _serialized: id } });
    for (const id of ['a', 'b', 'a']) before.ingest(message(id));
    const after = followChats(options);
    assert.equal(await after.command('list'), `+${number}`);
    await after.tick();
    assert.equal(sent[0][0], owner);
    assert.match(sent[0][1], /2 pesan/);
    after.ingest(message('c'));
    await after.tick();
    assert.equal(sent.length, 1);
    time = 60000;
    await after.tick();
    await followChats(options).tick();
    assert.equal(sent.length, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('pengiriman proaktif berhenti sementara setelah tiga kegagalan berturut-turut', async () => {
  let time = 0;
  let sent = 0;
  const proactive = proactiveDelivery({ active: () => true, now: () => time, send: async () => {
    sent++;
    if (sent < 4) throw new Error('WhatsApp tidak tersedia');
  } });
  for (let index = 0; index < 3; index++) await assert.rejects(proactive.notify('owner', 'pesan'), /tidak tersedia/);
  assert.equal(proactive.available(), false);
  await assert.rejects(proactive.notify('owner', 'pesan'), /dijeda/);
  time = 15 * 60000;
  await proactive.notify('owner', 'pesan baru');
  assert.equal(sent, 4);
});
