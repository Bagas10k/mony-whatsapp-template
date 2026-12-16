const { randomUUID } = require('node:crypto');
const { readList, saveList } = require('./state-file');
const day = 86_400_000;
const grace = 300_000;
const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function nextDaily(time, clock) {
  const [hours, minutes] = clock.split(':').map(Number);
  const offset = 7 * 3_600_000;
  const today = Math.floor((time + offset) / day) * day - offset + (hours * 60 + minutes) * 60_000;
  return today > time ? today : today + day;
}

function reminders({ file, owner, active, send, allowedTarget = () => false, now = Date.now }) {
  let entries = readList(file);
  let busy = false;

  function save(next) {
    saveList(file, next);
    entries = next;
  }

  function command(input, target = owner()) {
    const mine = entries.filter(entry => entry.target === target);
    const [action, value, ...words] = input.trim().split(/\s+/);
    if (action === 'list' && !value) return mine.length ? mine.slice(-20).reverse().map(item => `${item.id} · ${item.clock ? `harian ${item.clock} WIB` : item.status} · ${new Date(item.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB · ${item.text.slice(0, 90)}`).join('\n') : 'Belum ada pengingat.';
    if (action === 'cancel' && !words.length) {
      if (!mine.some(item => item.id === value && item.status === 'menunggu')) throw new Error('ID pengingat aktif tidak ditemukan.');
      save(entries.filter(item => item.id !== value || item.target !== target));
      return `Pengingat ${value} dibatalkan.`;
    }
    const daily = action === 'daily';
    const minutes = Number(action);
    const text = (daily ? words : [value, ...words]).join(' ').trim();
    const validTime = daily ? clockPattern.test(value || '') : /^\d+$/.test(action) && minutes >= 1 && minutes <= 43200;
    if (!target || !validTime || !text || text.length > 500) {
      throw new Error('Sebutkan kapan dan apa yang perlu diingat. Contoh: “Ingatkan saya setiap hari jam 07:00 WIB untuk cek agenda.”');
    }
    if (mine.filter(item => item.status === 'menunggu').length >= 20) throw new Error('Maksimal 20 pengingat aktif.');
    const id = randomUUID().slice(0, 8);
    save([...entries.filter(item => item.status === 'menunggu' || item.at > now() - 7 * 86400000),
      { id, target, at: daily ? nextDaily(now(), value) : now() + minutes * 60000, text, status: 'menunggu', ...(daily && { clock: value }) }]);
    return daily ? `Pengingat ${id} dijadwalkan setiap hari jam ${value} WIB.` : `Pengingat ${id} dijadwalkan ${minutes} menit lagi.`;
  }

  async function tick() {
    if (busy || !active()) return;
    const time = now();
    const item = entries.filter(entry => (entry.target === owner() || allowedTarget(entry.target)) && entry.status === 'menunggu' && entry.at <= time)
      .sort((first, second) => first.at - second.at)[0];
    if (!item) return;
    busy = true;
    try {
      if (item.clock) {
        // Persist the next occurrence first: never retry an uncertain send or replay a backlog.
        save(entries.map(entry => entry.id === item.id ? { ...entry, at: nextDaily(time, item.clock) } : entry));
        if (time - item.at <= grace) await send(item.target, `Pengingat: ${item.text}`);
        return;
      }
      const update = status => save(entries.map(entry => entry.id === item.id ? { ...entry, status } : entry));
      // Claim before sending. After a crash an uncertain send is never retried automatically.
      update('belum dikonfirmasi');
      await send(item.target, `Pengingat: ${item.text}`);
      update('terkirim');
    } finally { busy = false; }
  }

  return { command, tick };
}

module.exports = { reminders };
