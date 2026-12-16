const { digits, phone } = require('./bridge');
const { readList, saveList } = require('./state-file');

function followChats({ client, active, notify, file, now = Date.now }) {
  let contacts = readList(file);
  let nextNotification = 0;
  let sending = false;
  const seen = new Set();
  const currentOwner = () => client.info?.wid?._serialized;

  function save(next) {
    saveList(file, next);
    contacts = next;
  }

  async function command(input) {
    const owner = currentOwner();
    if (!active() || !owner) throw new Error('WhatsApp belum terhubung.');
    const [action, number, ...extra] = input.trim().split(/\s+/);
    const mine = contacts.filter(contact => contact.owner === owner);
    if (action === 'list' && !number) return mine.map(contact => `+${contact.number}`).join('\n') || 'Belum ada chat yang diikuti.';
    if (!['add', 'remove'].includes(action) || !phone.test(number || '') || extra.length) {
      throw new Error('Gunakan mony /follow add +628xxx, /follow remove +628xxx, atau /follow list.');
    }
    const normalized = digits(number);
    const matches = contact => contact.owner === owner && contact.number === normalized;
    if (action === 'remove') {
      save(contacts.filter(contact => !matches(contact)));
      return 'Pemantauan kontak dihentikan.';
    }
    if (contacts.some(matches)) return 'Kontak ini sudah diikuti.';
    if (mine.length >= 10) throw new Error('Maksimal 10 chat yang diikuti.');
    const id = await client.getNumberId(normalized);
    if (!active() || !id?._serialized || id._serialized === owner) throw new Error('Chat kontak tidak tersedia.');
    const [identity] = await client.getContactLidAndPhone([id._serialized]);
    if (!active() || currentOwner() !== owner) throw new Error('Koneksi WhatsApp berubah.');
    if (identity?.lid === owner || identity?.pn === owner) throw new Error('Tidak perlu mengikuti chat ke diri sendiri.');
    save([...contacts, { number: normalized, id: id._serialized, lid: identity?.lid, owner, pending: 0 }]);
    return 'Chat diikuti. Pesan baru digabung dalam maksimal satu notifikasi per menit.';
  }

  function ingest(msg) {
    if (!active() || msg.fromMe || msg.broadcast || msg.isStatus || !msg.from || !msg.id?._serialized) return;
    const id = msg.id._serialized;
    const contact = contacts.find(item => item.owner === currentOwner() && (item.id === msg.from || item.lid === msg.from));
    if (!contact || seen.has(id) || contact.lastId === id || contact.pending >= 999) return;
    seen.add(id);
    if (seen.size > 1000) seen.delete(seen.values().next().value);
    save(contacts.map(item => item === contact ? { ...item, pending: item.pending + 1, lastId: id } : item));
  }

  async function tick() {
    if (!active() || sending || now() < nextNotification) return;
    const owner = currentOwner();
    const pending = new Set(contacts.filter(item => item.owner === owner && item.pending > 0));
    if (!pending.size) return;
    const text = [...pending].map(item => `+${item.number}: ${item.pending}${item.pending === 999 ? '+' : ''} pesan`).join('\n');
    sending = true;
    try {
      // Claim the batch before sending; a failure must not resend this batch.
      save(contacts.map(item => pending.has(item) ? { ...item, pending: 0 } : item));
      nextNotification = now() + 60000;
      await notify(owner, `Pesan baru dari chat yang kamu ikuti:\n${text}\nKetik mony /chat +628xxx untuk ringkasan.`);
    } finally { sending = false; }
  }

  return { command, ingest, tick };
}

module.exports = { followChats };
