const { randomBytes } = require('node:crypto');
const { readList, saveList } = require('./state-file');

const maxAge = 7 * 86_400_000;
const draftAge = 86_400_000;
const token = () => randomBytes(16).toString('hex');
const route = /^\/pages\/([0-9a-f]{32})$/;
const escapeHtml = text => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function parsePage(input) {
  if (typeof input !== 'string' || input.length > 8000) throw new Error('Isi halaman maksimal 8.000 karakter.');
  const [title, ...items] = input.split(/\r?\n|\|/).map(s => s.trim()).filter(Boolean);
  if (!title || !items.length || items.length > 50) throw new Error('Sertakan judul dan 1–50 item untuk halaman.');
  return { title, items };
}

function renderPage(input) {
  const { title, items } = parsePage(input);
  return `<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font:1rem/1.6 system-ui;margin:8vw;max-width:48rem}li{padding:.3rem 0}h1{line-height:1.2}</style><main><h1>${escapeHtml(title)}</h1><ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul></main></html>`;
}

function previewCaption(input, canPublish) {
  const { title, items } = parsePage(input);
  const clip = value => {
    const chars = [...value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')];
    return chars.length > 120 ? `${chars.slice(0, 120).join('')}…` : chars.join('');
  };
  return [`Pratinjau: ${clip(title)}`, ...items.slice(0, 3).map(item => `• ${clip(item)}`),
    ...(items.length > 3 ? [`+${items.length - 3} poin lain di lampiran.`] : []), '',
    canPublish
      ? 'Belum dipublikasikan. Setelah terbit, siapa pun yang punya link bisa membukanya. Link berlaku hingga 24 jam. Cek HTML lengkap, lalu balas lampiran ini: “Terbitkan halaman itu”.'
      : 'Publikasi link belum aktif. Halaman tersedia sebagai lampiran HTML.'].join('\n');
}

// One process owns this store. Renders cannot be replaced with externally supplied HTML.
function pageStore({ file, now = Date.now }) {
  const active = time => readList(file).filter(row => row.expiresAt > time);
  const latest = owner => active(now()).find(row => row.kind === 'draft' && row.owner === owner);
  return {
    latest,
    markPreview(owner, version, messageId) {
      if (typeof messageId !== 'string' || !messageId) return false;
      const rows = active(now());
      const draft = rows.find(row => row.kind === 'draft' && row.owner === owner && row.version === version);
      if (!draft) return false;
      draft.previewId = messageId;
      saveList(file, rows);
      return true;
    },
    draft(owner, input) {
      if (typeof owner !== 'string' || !owner) throw new Error('Pemilik draf tidak valid.');
      const time = now();
      const row = { kind: 'draft', owner, version: token(), html: renderPage(input), expiresAt: time + draftAge };
      const rest = active(time).filter(item => item.kind !== 'draft' || item.owner !== owner);
      if (rest.length >= 200) throw new Error('Penyimpanan halaman penuh.');
      saveList(file, [...rest, row]);
      return row;
    },
    publish(owner, version, ttl = draftAge) {
      if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttl > maxAge) throw new Error('Masa berlaku halaman tidak valid.');
      const time = now();
      const rows = active(time);
      const draft = rows.find(row => row.kind === 'draft' && row.owner === owner && row.version === version);
      if (!draft) throw new Error('Versi draf tidak berlaku. Tinjau ulang.');
      const existing = rows.find(row => row.kind === 'page' && row.owner === owner && row.version === version);
      if (existing) return { path: `/pages/${existing.id}`, expiresAt: existing.expiresAt, created: false };
      if (rows.length >= 200) throw new Error('Penyimpanan halaman penuh.');
      const page = { ...draft, kind: 'page', id: token(), expiresAt: time + ttl };
      saveList(file, [...rows, page]);
      return { path: `/pages/${page.id}`, expiresAt: page.expiresAt, created: true };
    },
    get(path) {
      const id = route.exec(path)?.[1];
      return id ? active(now()).find(row => row.kind === 'page' && row.id === id)?.html : undefined;
    },
    revoke(owner, path) {
      const id = route.exec(path)?.[1];
      if (!id) return false;
      const rows = active(now());
      const next = rows.filter(row => !(row.kind === 'page' && row.owner === owner && row.id === id));
      if (next.length === rows.length) return false;
      saveList(file, next);
      return true;
    }
  };
}

function localPublisher(store) {
  return {
    publish: store.publish,
    revoke: store.revoke,
    async verify(origin, path, expected) {
      if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) || !route.test(path)) return false;
      try {
        const res = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(3000) });
        if (res.status !== 200 || !res.headers.get('content-type')?.startsWith('text/html;')) return false;
        return await res.text() === expected;
      } catch { return false; }
    },
    handle(req, res) {
      const headers = {
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
      };
      let html;
      if (req.method === 'GET' || req.method === 'HEAD') {
        try { html = store.get(req.url); }
        catch { res.writeHead(503, headers); res.end(); return; }
      }
      res.writeHead(html === undefined ? 404 : 200, { ...headers, 'content-type': html === undefined ? 'text/plain; charset=utf-8' : 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
    }
  };
}

module.exports = { renderPage, previewCaption, pageStore, localPublisher };
