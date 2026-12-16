const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { parseArgs } = require('node:util');
const readline = require('node:readline');
const { Client, LocalAuth, NoAuth } = require('whatsapp-web.js');
const qr = require('qrcode-terminal');
const { bridge, validate, phone, digits, timing, confirmSent } = require('./bridge');
const { ask } = require('./model');
const { startPairingPage } = require('./pairing');
const { ownerChat } = require('./agent');
const { guardOutgoing } = require('./outgoing');
const { reminders } = require('./reminders');
const { followChats } = require('./follow');
const { proactiveDelivery } = require('./proactive');
const { activityLog } = require('./activity');
const { pageStore } = require('./pages');
const { startPageHost } = require('./page-host');

async function start() {
  process.umask(0o077);
  const { values: options } = parseArgs({ options: {
    pair: { type: 'string' }, 'check-link': { type: 'boolean' }, web: { type: 'boolean' }
  } });
  const checkLink = options['check-link'];
  if (options.pair !== undefined && !phone.test(options.pair)) throw new Error('Gunakan --pair +628xxx (format internasional)');
  if (checkLink && (options.pair || options.web)) throw new Error('Gunakan --check-link tanpa --pair atau --web');
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  if (!checkLink && !options.web && !interactive) throw new Error('Jalankan di terminal interaktif agar pairing tidak masuk log layanan');
  const settings = checkLink ? null : validate(JSON.parse(readFileSync(join(__dirname, 'settings.json'), 'utf8')));
  if (settings && !settings.allowed.length) console.log('Auto-reply nonaktif: allowed kosong di settings.json.');
  const domainPage = options.web && process.env.MONY_PAIRING_SOCKET;
  const client = new Client({
    authStrategy: checkLink ? new NoAuth() : new LocalAuth({ dataPath: join(__dirname, '.wa-auth') }),
    webVersionCache: checkLink || domainPage ? { type: 'none' } : { type: 'local', path: join(__dirname, '.wa-cache') },
    authTimeoutMs: 60000,
    qrMaxRetries: domainPage ? 0 : 10,
    deviceName: 'Mony Assistant',
    ...(options.pair && { pairWithPhoneNumber: { phoneNumber: digits(options.pair), showNotification: true } }),
    puppeteer: { headless: true, args: ['--disable-dev-shm-usage'],
      ...(process.env.WA_CHROME && { executablePath: process.env.WA_CHROME }) }
  });
  let codeRequested = Boolean(options.pair);
  const activity = activityLog();
  let app;
  const control = settings && require('./control').control();
  const page = options.web ? await startPairingPage(domainPage, async number => {
    const wasUsingCode = codeRequested;
    codeRequested = true;
    try { await client.requestPairingCode(number, true); }
    catch (error) { codeRequested = wasUsingCode; throw error; }
  }, (action, payload) => app.deliver(action, payload), activity.list, control) : null;
  if (page) console.log(page.url ? `Halaman pairing pribadi: ${page.url}` : 'Halaman pairing tersedia melalui socket lokal.');
  const pages = settings && pageStore({ file: join(__dirname, '.mony-pages.json') });
  let pageHosting;
  if (pages) {
    try { pageHosting = await startPageHost(pages); }
    catch { console.error('Publikasi halaman dinonaktifkan: cek MONY_PAGE_ORIGIN dan MONY_PAGE_PORT.'); }
  }
  let ready = false, closing = false, input, timer;
  let remindersTimer;
  const stop = new AbortController();
  const close = async (code = 0) => {
    if (closing) return;
    closing = true; ready = false; clearTimeout(timer); clearTimeout(remindersTimer); input?.close();
    stop.abort();
    page?.close();
    await pageHosting?.close();
    try { await client.destroy(); } catch { code ||= 1; }
    process.exit(code);
  };
  const active = () => ready && !closing;
  const isOutgoing = settings && guardOutgoing(client);
  const delay = text => timing(text, undefined, settings.replyTiming);
  const configuredOwner = settings?.ownerNumber && digits(settings.ownerNumber);
  const privateOwner = configuredOwner && settings.allowed.map(digits).includes(configuredOwner) ? configuredOwner : undefined;
  const guestSettings = settings && { ...settings, allowed: settings.allowed.filter(n => digits(n) !== privateOwner) };
  app = settings && bridge({ client, settings: guestSettings, ask, active, delay });
  const { readList, saveList } = require('./state-file');
  const sessionsFile = join(__dirname, '.mony-agent-sessions.json');
  const sessionStore = { load: () => readList(sessionsFile), save: rows => saveList(sessionsFile, rows) };
  client.on('qr', token => {
    if (closing || ready || codeRequested) return;
    if (checkLink) { console.log('WA_QR_RECEIVED'); void close(); return; }
    clearTimeout(timer);
    if (page) { void page.setQr(token); return; }
    console.log('WhatsApp → Perangkat tertaut → Tautkan perangkat. Jangan bagikan QR.');
    qr.generate(token, { small: true });
  });
  client.on('code', code => {
    if (closing || ready || checkLink) return;
    clearTimeout(timer);
    if (page) { page.setCode(code); return; }
    console.log(`Kode pairing pribadi: ${code}`);
  });
  client.on('authenticated', () => { if (!closing && !ready) page?.setStatus('authenticated'); });
  client.on('ready', () => {
    if (closing || checkLink) return;
    clearTimeout(timer);
    ready = true;
    page?.setStatus('ready');
    activity.record('Terhubung', settings.allowed.length ? 'WhatsApp siap menerima pesan.' : 'WhatsApp siap. Agent menerima chat ke diri sendiri; auto-reply kontak lain nonaktif.');
    console.log(interactive ? 'WA_READY — ketik help untuk perintah.' : 'WA_READY');
  });
  client.on('auth_failure', () => { console.error('Autentikasi gagal. Periksa Perangkat tertaut di ponsel.'); void close(1); });
  client.on('disconnected', reason => { console.error('WhatsApp terputus:', reason); void close(1); });
  if (app) {
    const proactive = proactiveDelivery({ active, send: async (target, text) => confirmSent(await client.sendMessage(target, text, {
      sendSeen: false, parseVCards: false, linkPreview: false, waitUntilMsgSent: true
    })) });
    const reminder = reminders({ file: join(__dirname, '.mony-reminders.json'), active: proactive.available,
      owner: () => client.info?.wid?._serialized, send: proactive.notify,
      allowedTarget: target => Boolean(privateOwner && target === `${privateOwner}@c.us`)
    });
    const follow = followChats({ client, active, notify: proactive.notify, file: join(__dirname, '.mony-follow.json') });
    async function tickProactive() {
      try { await reminder.tick(); }
      catch { console.error('Pengiriman pengingat belum dikonfirmasi.'); }
      if (proactive.available()) {
        try { await follow.tick(); }
        catch { console.error('Notifikasi kontak belum dikonfirmasi.'); }
      }
      if (!closing) remindersTimer = setTimeout(tickProactive, 15000);
    }
    remindersTimer = setTimeout(tickProactive, 15000);
    client.on('message', msg => app.ingest(msg)?.catch(error => console.error('Balasan gagal:', error.message)));
    client.on('message', msg => {
      try { follow.ingest(msg); }
      catch { console.error('Data pemantauan kontak belum tersimpan.'); }
    });
    const handleOwnerChat = ownerChat({ client, active, deliver: app.deliver, reminder: reminder.command, follow: follow.command,
      pages, pageHosting,
      record: activity.record, isOutgoing, signal: stop.signal, delay, ownerNumber: privateOwner, sessionStore, archive: control.archive });
    client.on('message_create', msg => {
      if (!active()) return;
      if (!msg.fromMe) {
        if (msg.type === 'chat' && !msg.broadcast && !msg.isStatus && /@(c\.us|lid)$/.test(msg.from || '')) {
          activity.record('Pesan masuk', settings.allowed.length
            ? 'DM diterima; bridge memeriksa apakah nomor memiliki izin.'
            : 'DM dari akun lain terdeteksi. Auto-reply nonaktif karena daftar kontak kosong.');
        }
      }
      handleOwnerChat(msg).catch(() => activity.record('Gagal', 'Terjadi galat saat menangani pesan atau mengirim balasan.'));
    });
  }
  process.on('unhandledRejection', error => { if (!closing) { console.error('WhatsApp gagal:', error?.message || error); void close(1); } });
  process.once('SIGINT', () => void close());
  process.once('SIGTERM', () => void close());
  const startupSeconds = checkLink ? 75 : 120;
  timer = setTimeout(() => {
    console.error(checkLink ? 'QR belum diterima dalam 75 detik.' : 'WhatsApp belum siap atau belum meminta pairing dalam 120 detik.');
    void close(1);
  }, startupSeconds * 1000);
  if (app && interactive) {
    input = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 0 });
    let busy = false;
    input.on('SIGINT', () => void close());
    input.on('close', () => void close());
    input.on('line', async line => {
      if (line.trim() === 'quit') { void close(); return; }
      if (!line.trim()) return;
      if (busy) { console.error('Tunggu perintah sebelumnya selesai.'); return; }
      busy = true;
      try { console.log(await app.command(line.trim())); } catch (error) { console.error(error.message); }
      finally { busy = false; }
    });
  }
  try { await client.initialize(); } catch (error) { if (!closing) { console.error(error?.message || error); await close(1); } }
}
start().catch(error => { console.error(error.message); process.exitCode = 1; });
