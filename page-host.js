const { createServer } = require('node:http');
const { localPublisher } = require('./pages');

async function startPageHost(store, env = process.env) {
  if (!env.MONY_PAGE_ORIGIN) return null;
  let url;
  try { url = new URL(env.MONY_PAGE_ORIGIN); } catch { /* report configuration below */ }
  if (url?.protocol !== 'https:' || ![url.origin, `${url.origin}/`].includes(env.MONY_PAGE_ORIGIN)) {
    throw new Error('MONY_PAGE_ORIGIN harus berupa origin HTTPS tanpa path atau kredensial.');
  }
  const value = env.MONY_PAGE_PORT ?? '3200';
  if (!/^\d{1,5}$/.test(value) || Number(value) > 65535) throw new Error('MONY_PAGE_PORT tidak valid.');
  const publisher = localPublisher(store);
  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 }, publisher.handle);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(value), '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const get = async path => {
    if (!/^\/pages\/[0-9a-f]{32}$/.test(path)) throw new Error('Path halaman tidak valid.');
    return fetch(url.origin + path, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  };
  return {
    origin: url.origin,
    port: server.address().port,
    publish: publisher.publish,
    async revoke(owner, path) {
      if (!publisher.revoke(owner, path)) return false;
      const res = await get(path);
      await res.body?.cancel();
      if (res.status !== 404) throw new Error('Pencabutan belum terverifikasi dari HTTPS.');
      return true;
    },
    async verify(origin, path, expected) {
      if (origin !== url.origin) return false;
      try {
        const res = await get(path);
        if (res.status !== 200 || !res.headers.get('content-type')?.startsWith('text/html;')) {
          await res.body?.cancel();
          return false;
        }
        const expectedBytes = Buffer.from(expected);
        let offset = 0;
        for await (const chunk of res.body) {
          if (!expectedBytes.subarray(offset, offset + chunk.length).equals(chunk)) return false;
          offset += chunk.length;
        }
        return offset === expectedBytes.length;
      } catch { return false; }
    },
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); })
  };
}

module.exports = { startPageHost };
