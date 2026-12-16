const fs = require('node:fs');
const { join } = require('node:path');
const { homedir } = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');

const quota = 2_000_000_000;
const idPattern = /^[0-9a-f]{32}$/;
const digest = text => createHash('sha256').update(text).digest('hex');
const allowedMedia = /^(image\/(jpeg|png|webp)|video\/mp4|application\/(pdf|json)|text\/(plain|csv|markdown|html))$/;

function control({ root = __dirname, home = process.env.MONY_HERMES_HOME || join(homedir(), '.hermes/profiles', process.env.MONY_PROFILE || 'mony'), limit = quota } = {}) {
  const assets = join(root, '.mony-assets');
  function text(file) {
    try { return fs.readFileSync(file, 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return ''; throw e; }
  }
  const json = (file, fallback) => { const value = text(file); return value ? JSON.parse(value) : fallback; };
  function inventory() {
    fs.mkdirSync(assets, { mode: 0o700, recursive: true });
    return fs.readdirSync(assets, { withFileTypes: true }).filter(entry => entry.isDirectory() && idPattern.test(entry.name)).map(entry => {
      const folder = join(assets, entry.name);
      return { ...JSON.parse(fs.readFileSync(join(folder, 'meta.json'), 'utf8')), id: entry.name, size: fs.statSync(join(folder, 'data')).size };
    }).sort((a,b) => b.at.localeCompare(a.at));
  }
  function archive(media, key, origin = 'WhatsApp masuk') {
    if (!allowedMedia.test(media?.mimetype || '') || typeof media.data !== 'string' || media.data.length > 23_000_000) throw new Error('Jenis atau ukuran aset tidak didukung.');
    const data = Buffer.from(media.data, 'base64');
    if (!data.length || data.length > 16 * 1024 * 1024) throw new Error('Ukuran aset harus di bawah 16 MiB.');
    const id = key ? digest(key).slice(0,32) : randomUUID().replaceAll('-', '');
    const rows = inventory();
    if (rows.some(item => item.id === id)) return id;
    if (rows.reduce((sum,row) => sum + row.size, 0) + data.length > limit) throw new Error('Penyimpanan aset penuh. Hapus aset yang tidak dibutuhkan dari pusat kendali.');
    const staging = fs.mkdtempSync(join(assets, '.upload-'));
    try {
      const name = String(media.filename || 'lampiran').replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0,120);
      fs.writeFileSync(join(staging, 'data'), data, { mode: 0o600 });
      fs.writeFileSync(join(staging, 'meta.json'), JSON.stringify({ name, mimetype: media.mimetype, origin, at: new Date().toISOString() }), { mode: 0o600 });
      fs.renameSync(staging, join(assets, id));
    } finally { fs.rmSync(staging, { force: true, recursive: true }); }
    return id;
  }
  function asset(id) {
    if (!idPattern.test(id || '')) return null;
    const row = inventory().find(item => item.id === id);
    return row ? { ...row, file: join(assets, id, 'data') } : null;
  }
  function snapshot() {
    const rows = inventory();
    const soul = text(join(home, 'SOUL.md'));
    const notes = ['USER', 'MEMORY'].map(name => {
      const value = text(join(home, 'memories', `${name}.md`));
      return { name, version: digest(value), entries: value.trim() ? value.trim().split('\n§\n') : [] };
    });
    const usage = json(join(home, 'skills', '.usage.json'), {});
    const skills = Object.entries(usage).map(([name, s]) => ({ name, source: s.created_by, uses: s.use_count || 0, changes: s.patch_count || 0, last: s.last_used_at || s.last_patched_at, state: s.state }));
    const jobs = json(join(home, 'cron', 'jobs.json'), { jobs: [] });
    const cron = jobs.jobs.map(j => ({ id: j.id, name: j.name, schedule: j.schedule_display || j.schedule?.expr || j.schedule?.kind, next: j.next_run_at, last: j.last_status, enabled: j.enabled }));
    const reminders = json(join(root, '.mony-reminders.json'), []).map(r => ({ id: r.id, text: r.text, at: r.at, status: r.status }));
    return { assets: rows, quota: limit, used: rows.reduce((sum,row) => sum + row.size, 0), soul, soulVersion: digest(soul), notes, skills, cron, reminders };
  }
  async function mutate(body) {
    if (body?.action === 'deleteAsset') {
      const row = asset(body.id);
      if (!row) throw Object.assign(new Error('Aset tidak ditemukan.'), { status: 404 });
      fs.rmSync(join(assets, row.id), { recursive: true });
      return;
    }
    let path, args;
    if (body?.action === 'saveSoul' && typeof body.value === 'string' && body.value.length <= 12000) {
      if (body.value.includes('\0')) throw Object.assign(new Error('Pedoman tidak valid.'), { status: 400 });
      path = join(home, 'SOUL.md'); args = ['soul', Buffer.from(body.value).toString('base64')];
    } else if (body?.action === 'deleteMemory' && ['USER', 'MEMORY'].includes(body.name) && Number.isSafeInteger(body.index) && body.index >= 0) {
      path = join(home, 'memories', `${body.name}.md`); args = ['memory', String(body.index)];
    } else throw Object.assign(new Error('Aksi atau nilai tidak valid.'), { status: 400 });
    if (!/^[a-f0-9]{64}$/.test(body.version || '')) throw Object.assign(new Error('Muat ulang data sebelum mengubahnya.'), { status: 400 });
    try {
      await new Promise((resolve, reject) => {
        const [kind, value] = args;
        const child = execFile('/usr/bin/python3', [join(__dirname, 'control-edit.py'), path, body.version, kind], { timeout: 4000 }, error => error ? reject(error) : resolve());
        child.stdin.on('error', () => {});
        child.stdin.end(kind === 'soul' ? Buffer.from(value, 'base64') : value);
      });
    }
    catch (e) { if (e.code === 3) throw Object.assign(new Error('Data berubah. Muat ulang sebelum mencoba lagi.'), { status: 409 }); throw e; }
  }
  return { archive, snapshot, asset, mutate };
}
module.exports = { control };
