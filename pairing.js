const { randomBytes, timingSafeEqual } = require('node:crypto');
const { readFileSync, createReadStream } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const QRCode = require('qrcode');
const { phone, digits } = require('./bridge');
const { maxImageBody } = require('./media');

const host = '127.0.0.1';
const port = 3199;
const address = `${host}:${port}`;

async function startPairingPage(socketPath, requestCode, deliver, activity = () => [], control) {
  const token = socketPath ? null : randomBytes(24).toString('base64url');
  const authorization = token && Buffer.from(`Bearer ${token}`);
  const html = readFileSync(join(__dirname, 'pairing.html'));
  const script = readFileSync(join(__dirname, 'pairing-client.js'));
  const controlScript = readFileSync(join(__dirname, 'control-client.js'));
  let state = { status: 'starting' };
  let nextCodeRequest = 0;
  let requestingCode = false;

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");

    function send(code, type, body) {
      res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8` });
      res.end(body);
    }

    if (req.headers.host !== address) return send(403, 'text/plain', 'Alamat pairing tidak valid');
    if (req.method === 'GET' && req.url === '/') return send(200, 'text/html', html);
    if (req.method === 'GET' && req.url === '/pairing-client.js') return send(200, 'text/javascript', script);
    if (req.method === 'GET' && req.url === '/control-v1.js') return send(200, 'text/javascript', controlScript);
    if (['/state', '/logs', '/code', '/send', '/status'].includes(req.url)) {
      const supplied = Buffer.from(req.headers.authorization || '');
      if (authorization && (supplied.length !== authorization.length || !timingSafeEqual(supplied, authorization))) {
        return send(401, 'text/plain', 'Tautan pairing tidak valid');
      }
    }
    if (control && (req.url === '/control' || /^\/asset\/[0-9a-f]{32}$/.test(req.url))) {
      // For the domain, only the admin-email gateway may forward control requests.
      const supplied = Buffer.from(req.headers.authorization || '');
      if (socketPath ? req.headers['x-mony-admin'] !== '1' : (supplied.length !== authorization.length || !timingSafeEqual(supplied, authorization))) {
        return send(401, 'text/plain', 'Akses pusat kendali tidak tersedia.');
      }
      try {
        if (req.method === 'GET' && req.url === '/control') return send(200, 'application/json', JSON.stringify(control.snapshot()));
        if (req.method === 'GET' && req.url.startsWith('/asset/')) {
          const row = control.asset(req.url.slice(7));
          if (!row) return send(404, 'text/plain', 'Aset tidak ditemukan.');
          res.setHeader('Content-Disposition', `attachment; filename="${row.name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'aset'}"`);
          res.setHeader('Content-Length', row.size);
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
          return createReadStream(row.file).on('error', () => res.destroy()).pipe(res);
        }
        if (req.method === 'POST' && req.url === '/control') {
          if (!socketPath && req.headers.origin !== `http://${address}`) return send(403, 'text/plain', 'Asal permintaan tidak valid.');
          if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415, 'text/plain', 'JSON diperlukan.');
          const parts = []; let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 52000) return send(413, 'text/plain', 'Permintaan terlalu panjang.');
            parts.push(chunk);
          }
          let body;
          try { body = JSON.parse(Buffer.concat(parts)); } catch { return send(400, 'text/plain', 'JSON tidak valid.'); }
          await control.mutate(body);
          return send(200, 'application/json', JSON.stringify(control.snapshot()));
        }
      } catch (error) { return send(error.status || 500, 'text/plain', error.status ? error.message : 'Data pusat kendali belum bisa diproses.'); }
    }
    if (req.method === 'GET' && req.url === '/state') return send(200, 'application/json', JSON.stringify(state));
    if (req.method === 'GET' && req.url === '/logs') return send(200, 'application/json', JSON.stringify(activity()));
    if (req.method === 'POST' && ['/send', '/status'].includes(req.url)) {
      if (!socketPath && req.headers.origin !== `http://${address}`) return send(403, 'text/plain', 'Asal permintaan tidak valid');
      if (!deliver || state.status !== 'ready') return send(409, 'text/plain', 'WhatsApp belum terhubung.');
      let payload;
      try {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > maxImageBody) return send(413, 'text/plain', 'Foto maksimal 5 MB.');
          chunks.push(chunk);
        }
        payload = JSON.parse(Buffer.concat(chunks).toString());
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
      } catch { return send(400, 'text/plain', 'Permintaan tidak valid.'); }
      try { return send(200, 'text/plain', await deliver(req.url.slice(1), payload)); }
      catch (error) { return send(400, 'text/plain', error.message); }
    }
    if (req.method === 'POST' && req.url === '/code') {
      if (!socketPath && req.headers.origin !== `http://${address}`) return send(403, 'text/plain', 'Asal permintaan tidak valid');
      if (!requestCode || !['qr', 'code', 'qr-error'].includes(state.status)) return send(409, 'text/plain', 'Tunggu sampai WhatsApp siap untuk penautan.');
      if (Date.now() < nextCodeRequest) return send(429, 'text/plain', 'Tunggu 30 detik sebelum meminta kode lagi.');
      let number;
      try {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 128) return send(413, 'text/plain', 'Permintaan terlalu panjang.');
        }
        number = JSON.parse(body)?.number;
      } catch { return send(400, 'text/plain', 'Masukkan nomor dalam format internasional.'); }
      if (typeof number !== 'string' || !phone.test(number)) return send(400, 'text/plain', 'Masukkan nomor dalam format internasional.');
      if (requestingCode || Date.now() < nextCodeRequest || !['qr', 'code', 'qr-error'].includes(state.status)) {
        return send(409, 'text/plain', 'Permintaan lain sedang diproses.');
      }
      nextCodeRequest = Date.now() + 30000;
      requestingCode = true;
      try {
        await requestCode(digits(number));
        return send(202, 'text/plain', 'Kode diminta.');
      } catch { return send(502, 'text/plain', 'WhatsApp belum berhasil membuat kode. Coba lagi setelah 30 detik.'); }
      finally { requestingCode = false; }
    }
    send(404, 'text/plain', 'Halaman tidak ditemukan');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath ? { path: socketPath } : { port, host }, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  return {
    url: token ? `http://${address}/#${token}` : null,
    setStatus(status) { state = { status }; },
    setCode(code) { state = { status: 'code', code }; },
    async setQr(value) {
      const current = state = { status: 'preparing' };
      try {
        const qr = await QRCode.toDataURL(value, { width: 360, margin: 4 });
        if (state === current) state = { status: 'qr', qr };
      } catch {
        if (state === current) state = { status: 'qr-error' };
      }
    },
    close() { server.close(); server.closeAllConnections(); }
  };
}

module.exports = { startPairingPage };
