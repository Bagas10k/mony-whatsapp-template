const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ownerChat } = require('./agent');

const me = '628123456789@c.us';
const lid = '123456789@lid';
const other = '628111222333@c.us';

test('pin statis hanya dibaca di DM pemilik atau chat sendiri, tanpa model', async () => {
  const replies = [];
  const client = {
    info: { wid: { _serialized: me } },
    getContactLidAndPhone: async () => [{ lid, pn: other }],
    sendMessage: async (to, text) => {
      replies.push([to, text]);
      return { id: { _serialized: 'pin-reply' } };
    }
  };
  const unexpected = async () => assert.fail('pin tidak boleh masuk ke model');
  const handle = ownerChat({ client, active: () => true, ownerNumber: other.split('@')[0],
    analyze: unexpected, run: unexpected, wait: async () => {}, delay: () => ({ read: 0, typing: 0 }) });
  const pin = (id, override = {}) => ({ type: 'location', from: lid, id: { _serialized: id },
    body: 'mony /reset', location: { latitude: -7.7956, longitude: 110.3695 }, ...override });
  await handle(pin('unknown', { from: me }));
  await handle(pin('group', { from: '123@g.us' }));
  await handle(pin('forwarded', { isForwarded: true }));
  await handle(pin('live', { type: 'live_location' }));
  await handle(pin('owner'));
  await handle(pin('owner'));
  await handle(pin('self', { fromMe: true, to: me, location: { latitude: 0, longitude: 0 } }));
  await handle(pin('invalid', { location: { latitude: 91, longitude: 0 } }));
  assert.equal(replies.length, 3);
  assert.equal(replies[0][0], lid);
  assert.match(replies[0][1], /-7\.7956, 110\.3695/);
  assert.equal(replies[1][0], me);
  assert.match(replies[1][1], /0, 0/);
  assert.match(replies[2][1], /belum kebaca/);
});

test('hanya instruksi dari chat ke diri sendiri menjalankan agent Mony', async () => {
  const actions = [];
  const replies = [];
  const timing = [];
  const client = {
    info: { wid: { _serialized: me } },
    getContactLidAndPhone: async () => [{ lid, pn: me }],
    sendMessage: async (...args) => {
      replies.push(args);
      return { id: { _serialized: 'reply' } };
    }
  };
  const handle = ownerChat({ client, active: () => true, analyze: async () => '{"action":"chat","value":""}', wait: async ms => timing.push(ms),
    delay: () => ({ read: 18, typing: 31 }), run: async (...args) => {
    actions.push(args.slice(0, 2));
    return { text: '[Mony]\nSiap', session: 'session-1' };
  } });
  const message = (id, body, to = me) => ({
    fromMe: true, type: 'chat', to, id: { remote: to, _serialized: id }, body,
    getChat: async () => ({ sendStateTyping: async () => timing.push('typing'), clearState: async () => timing.push('clear') })
  });

  await handle({ ...message('inbound', 'mony ini DM'), fromMe: false });
  await handle(message('other', 'mony kirim ke orang lain', other));
  await handle(message('wrong-lid', 'mony bukan chat sendiri', '2222222@lid'));
  await handle(message('group', 'mony dari grup', '123456789@g.us'));
  await handle(message('own-reply', '[Mony]\nSiap'));
  await handle({ ...message('forwarded', 'mony /status jangan kirim'), isForwarded: true });
  assert.deepEqual(actions, []);
  assert.deepEqual(replies, []);

  const first = { ...message('first', 'buat rencana', lid), to: me };
  await Promise.all([handle(first), handle(first)]);
  assert.equal(timing[0], 18);
  assert.equal(timing[1], 'typing');
  assert.equal(timing.at(-1), 'clear');
  await handle({ ...message('second', 'lanjut'), id: { _serialized: 'second' } });
  await handle(message('reset', 'mony /reset'));
  await handle(message('third', 'mony mulai lagi'));

  assert.deepEqual(actions, [['buat rencana', undefined], ['lanjut', 'session-1'], ['mulai lagi', undefined]]);
  assert.deepEqual(replies.map(([to, body]) => [to, body]), [
    [lid, 'Siap'], [me, 'Siap'], [me, 'Percakapan baru dimulai.'], [me, 'Siap']
  ]);
});

test('owner /new membuka sesi baru, /ingat langsung ke Hermes dengan konteks owner', async () => {
  const calls = [];
  const replies = [];
  const client = {
    info: { wid: { _serialized: me } },
    sendMessage: async (to, body) => {
      replies.push(body);
      return { id: { _serialized: 'reply' } };
    }
  };
  const handle = ownerChat({ client, active: () => true, wait: async () => {},
    delay: () => ({ read: 0, typing: 0 }), sessionStore: { load: () => [[`self:${me}`, 'old']] },
    analyze: async () => { throw Error('Tidak diperlukan untuk perintah eksplisit'); },
    run: async (prompt, session, signal, context) => {
      calls.push({ prompt, session, context });
      return { text: 'Tersimpan', session: 'fresh' };
    } });
  const message = (id, body) => ({ fromMe: true, type: 'chat', to: me, id: { _serialized: id }, body });
  await handle(message('reset-alias', '/new'));
  await handle({ ...message('forwarded-learn', '/ingat teks ini'), isForwarded: true });
  await handle({ ...message('quoted-learn', '/ingat teks ini'), hasQuotedMsg: true, getQuotedMessage: async () => ({}) });
  await handle(message('learn', '/ingat Laporan sintetis memakai UTC.'));
  assert.deepEqual(calls.map(c => c.session), [undefined]);
  assert.match(calls[0].prompt, /Laporan sintetis memakai UTC/);
  assert.equal(calls[0].context.learningAllowed, true);
  assert.deepEqual(replies, ['Percakapan baru dimulai.', 'Perintah belajar tidak menerima kutipan atau lampiran. Kirim sebagai teks baru.', 'Tersimpan']);

  calls.length = replies.length = 0;
  await handle(message('natural-reset', 'Mony, kita mulai obrolan baru ya.'));
  await handle(message('natural-learn', 'Tolong ingat ya, laporan sintetis pakai UTC.'));
  await handle(message('normal-question', 'Bisa ingat format laporan ini?'));
  assert.deepEqual(calls.map(c => [c.prompt, c.session, c.context.explicitLearn]), [
    ['laporan sintetis pakai UTC.', undefined, true],
    ['Bisa ingat format laporan ini?', 'fresh', false]
  ]);
  assert.deepEqual(replies, ['Percakapan baru dimulai.', 'Tersimpan', 'Tersimpan']);
});
