const { randomInt } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { MessageAck } = require('whatsapp-web.js');
const { imageMedia, attachmentMedia } = require('./media');

const phone = /^\+?[1-9]\d{6,14}$/;
const digits = number => number.replace(/^\+/, '');
const normal = text => text.normalize('NFKC').toLocaleLowerCase('id').trim().replace(/\s+/g, ' ');
const textOptions = { sendSeen: false, parseVCards: false, linkPreview: false };
const dmOptions = { ...textOptions, waitUntilMsgSent: true };
const defaultTiming = { readMinMs: 120, readMaxMs: 350, typingMinMs: 250, typingMaxMs: 1800 };
const timing = (text, random = randomInt, limits = defaultTiming) => ({
  read: random(limits.readMinMs, limits.readMaxMs + 1),
  typing: limits.typingMaxMs === 0 ? 0 : Math.max(limits.typingMinMs, Math.min(limits.typingMaxMs, [...text].length * random(4, 10) + random(180, 381)))
});

function confirmSent(message) {
  if (message?.ack === MessageAck.ACK_ERROR) throw new Error('WhatsApp melaporkan pengiriman gagal');
  if (!message?.id?._serialized) throw new Error('WhatsApp tidak mengembalikan ID pesan; cek di ponsel sebelum mengulang');
  return message.id._serialized;
}

async function startTyping(msg, active, enabled, clock = () => performance.now()) {
  const chat = enabled && active() ? await msg.getChat().catch(() => null) : null;
  let started;
  if (chat && active()) {
    try { if (await chat.sendStateTyping() !== false) started = clock(); }
    catch { /* sending a reply does not depend on presence */ }
  }
  return {
    remaining: duration => started === undefined ? 0 : Math.max(0, duration - Math.floor(clock() - started)),
    clear: async () => { if (started !== undefined) await chat.clearState().catch(() => {}); }
  };
}

async function sendTypingReply({ client, msg, target, text, wait, delay, active, presence }) {
  if (!active()) return false;
  const duration = delay(text).typing;
  const typing = presence ?? await startTyping(msg, active, duration > 0);
  try {
    const remaining = typing.remaining(duration);
    if (remaining > 0 && active()) await wait(remaining);
    if (!active()) return false;
    confirmSent(await client.sendMessage(target, text, dmOptions));
    return true;
  } finally { if (!presence) await typing.clear(); }
}

function bridge({ client, settings, ask, wait = sleep, delay = timing, active = () => true, now = Date.now }) {
  const histories = new Map();
  const ids = new Set();
  const resolving = new Set();
  const lookups = new Map();
  let pending = 0;
  let queue = Promise.resolve();
  let nextManualSend = 0;
  let sending = false;
  const allowed = new Set(settings.allowed.map(digits));
  const phrases = settings.blockPhrases.map(normal);

  function ingest(msg) {
    const address = /^(\d+)@(c\.us|lid)$/.exec(msg.from || '');
    const id = msg.id?._serialized;
    if (!active() || msg.fromMe || msg.isStatus || msg.broadcast || msg.type !== 'chat' ||
        !address || typeof msg.body !== 'string' || !msg.body.trim() ||
        !id || ids.has(id) || resolving.has(id) || !allowed.size) return;
    if (address[2] === 'c.us') return enqueue(msg, address[1]);
    if (resolving.size >= 12) return;

    let lookup = lookups.get(msg.from);
    if (!lookup) {
      lookup = client.getContactLidAndPhone([msg.from]).finally(() => lookups.delete(msg.from));
      lookups.set(msg.from, lookup);
    }
    resolving.add(id);
    return resolveSender(msg, id, lookup);
  }

  async function resolveSender(msg, id, lookup) {
    let contact;
    try { [contact] = await lookup; }
    finally { resolving.delete(id); }
    const match = /^(\d+)@c\.us$/.exec(contact?.pn || '');
    if (match) return enqueue(msg, match[1]);
  }

  function enqueue(msg, sender) {
    if (!active() || !allowed.has(sender) || pending >= 12) return;
    ids.add(msg.id._serialized);
    if (ids.size > 1000) ids.delete(ids.values().next().value);
    pending++;
    const work = queue.then(async () => {
      if (!active() || !allowed.has(sender)) return;
      const body = msg.body.trim();
      const normalizedBody = phrases.length ? normal(body) : '';
      if (phrases.some(phrase => normalizedBody.includes(phrase))) {
        if (settings.blockContacts) {
          const contact = await msg.getContact();
          if (!active()) return;
          if (!await contact.block()) throw new Error('WhatsApp tidak mengonfirmasi pemblokiran');
          allowed.delete(sender);
          histories.delete(sender);
        }
        return;
      }
      const text = [...body].slice(0, 4000).join('');
      const input = [...(histories.get(sender) || []), { role: 'user', content: text }];
      await wait(delay('').read);
      if (!active()) return;
      try { await client.sendSeen(msg.from); } catch { /* read failure should not prevent reply */ }
      if (!active()) return;
      const presence = await startTyping(msg, active, delay('').typing > 0);
      try {
        if (!active()) return;
        const answer = await ask(input);
        if (await sendTypingReply({ client, msg, target: msg.from, text: answer, wait, delay, active, presence })) {
          histories.set(sender, [...input, { role: 'assistant', content: answer }].slice(-10));
        }
      } finally { await presence.clear(); }
    });
    queue = work.catch(() => {}).finally(() => { pending--; });
    return work;
  }

  async function deliver(action, { number, text = '', image, attachment } = {}, trustedAttachment = false) {
    if (!active()) throw new Error('Belum terhubung ke WhatsApp');
    if (action !== 'send' && action !== 'status') throw new Error('Aksi tidak valid');
    const media = attachment && trustedAttachment ? attachmentMedia(attachment) : image && imageMedia(image);
    const document = media && !/^(image|video)\//.test(media.mimetype);
    if (document && action === 'status') throw new Error('Dokumen tidak bisa diposting sebagai Status.');
    const max = action === 'status' && !media ? 700 : 3500;
    if (typeof text !== 'string' || (!text.trim() && !media) || [...text].length > max) {
      throw new Error(`Isi teks wajib diisi jika tanpa foto (maks. ${max} karakter).`);
    }
    if (action === 'send' && (typeof number !== 'string' || !phone.test(number))) throw new Error('Nomor harus dalam format internasional.');
    if (sending || now() < nextManualSend) throw new Error('Tunggu 15 detik sebelum mengirim lagi.');
    sending = true;
    try {
      let target = 'status@broadcast';
      if (action === 'send') {
        const id = await client.getNumberId(digits(number));
        if (!id?._serialized) throw new Error('Nomor tidak terdaftar di WhatsApp');
        target = id._serialized;
      }
      if (!active()) throw new Error('Koneksi WhatsApp terputus sebelum pesan dikirim');
      const options = action === 'send' ? dmOptions : textOptions;
      nextManualSend = now() + 15000;
      try {
        return `ID WhatsApp: ${confirmSent(await client.sendMessage(target, media || text.trim(), media ? { ...options, caption: text.trim(), sendMediaAsDocument: Boolean(document) } : options))}`;
      } catch (error) {
        if (typeof error.message === 'string' && error.message.startsWith('WhatsApp ')) throw error;
        throw new Error('Pengiriman belum dikonfirmasi. Cek di WhatsApp sebelum mencoba lagi.');
      }
    } finally { sending = false; }
  }

  async function command(line) {
    const [, action, args = ''] = /^(\S+)(?:\s+([\s\S]+))?$/.exec(line.trim()) || [];
    if (action === 'help' && !args) return 'Perintah: send +628xxx Pesan | status Isi status | help | quit';
    if (action === 'quit' && !args) return 'quit';
    if (!active()) throw new Error('Belum terhubung ke WhatsApp');
    if (action === 'status') {
      if (!args || [...args].length > 700) throw new Error('Status teks wajib 1–700 karakter');
      return deliver('status', { text: args });
    }
    if (action === 'send') {
      const [, number, text] = /^(\S+)\s+(.+)$/s.exec(args) || [];
      if (!number || !phone.test(number) || !text || [...text].length > 3500) throw new Error('Format: send +628xxx Pesan (maks. 3500 karakter)');
      return deliver('send', { number, text });
    }
    throw new Error('Perintah tidak dikenal; ketik help');
  }
  return { ingest, command, deliver };
}

function validate(settings) {
  if (!settings || !Array.isArray(settings.allowed) || settings.allowed.length > 100 ||
      settings.allowed.some(n => typeof n !== 'string' || !phone.test(n)) ||
      !Array.isArray(settings.blockPhrases) || settings.blockPhrases.some(p => typeof p !== 'string' || !normal(p)) ||
      typeof settings.blockContacts !== 'boolean') throw new Error('Cek settings.json: allowed, blockPhrases, dan blockContacts wajib valid');
  const overrides = settings.replyTiming;
  const replyTiming = { ...defaultTiming, ...overrides };
  if (overrides !== undefined && (!overrides || typeof overrides !== 'object' || Array.isArray(overrides) ||
      Object.keys(overrides).some(key => !Object.hasOwn(defaultTiming, key)))) throw new Error('Cek format replyTiming di settings.json');
  if (Object.values(replyTiming).some(value => !Number.isInteger(value) || value < 0 || value > 24000) ||
      replyTiming.readMinMs > replyTiming.readMaxMs || replyTiming.typingMinMs > replyTiming.typingMaxMs) {
    throw new Error('replyTiming membutuhkan rentang valid 0–24000 milidetik');
  }
  return { ...settings, replyTiming };
}
module.exports = { bridge, timing, validate, phone, digits, startTyping, sendTypingReply, confirmSent };
