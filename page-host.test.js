const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:https');
const { request } = require('node:http');
const tls = require('node:tls');
const { pageStore } = require('./pages');

test('page host opt-in binds loopback, rejects insecure configuration and closes cleanly', async t => {
  const { startPageHost } = require('./page-host');
  const dir = await mkdtemp(join(tmpdir(), 'mony-host-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = pageStore({ file: join(dir, 'pages.json') });
  assert.equal(await startPageHost(store, {}), null);
  await assert.rejects(startPageHost(store, { MONY_PAGE_ORIGIN: 'http://example.test' }), /HTTPS/);
  await assert.rejects(startPageHost(store, { MONY_PAGE_ORIGIN: 'https://example.test/prefix' }), /HTTPS/);
  const host = await startPageHost(store, { MONY_PAGE_ORIGIN: 'https://example.test', MONY_PAGE_PORT: '0' });
  t.after(host.close);
  assert.equal(host.origin, 'https://example.test');
  const draft = store.draft('owner', 'Synthetic agenda | Agenda item');
  const page = host.publish('owner', draft.version);
  const url = `http://127.0.0.1:${host.port}${page.path}`;
  assert.equal(await (await fetch(url)).text(), draft.html);
  assert.equal((await fetch(`http://127.0.0.1:${host.port}/state`)).status, 404);
  assert.equal(store.revoke('owner', page.path), true);
  assert.equal((await fetch(url)).status, 404);
  await host.close();
  await assert.rejects(fetch(url));
});

test('HTTPS reverse proxy verifies exact content and confirms revocation', {
  skip: typeof tls.setDefaultCACertificates !== 'function' && 'Uji TLS memerlukan Node.js 22.19+ atau 24.5+'
}, async t => {
  const { startPageHost } = require('./page-host');
  const dir = await mkdtemp(join(tmpdir(), 'mony-tls-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const prior = tls.getCACertificates('default');
  tls.setDefaultCACertificates([...prior, readFileSync(cert, 'utf8')]);
  t.after(() => tls.setDefaultCACertificates(prior));
  let upstream;
  const proxy = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const outgoing = request({ host: '127.0.0.1', port: upstream.port, path: req.url, method: req.method }, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    outgoing.on('error', () => res.writeHead(502).end());
    outgoing.end();
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { proxy.close(resolve); proxy.closeAllConnections(); }));
  const origin = `https://127.0.0.1:${proxy.address().port}`;
  const store = pageStore({ file: join(dir, 'pages.json') });
  upstream = await startPageHost(store, { MONY_PAGE_ORIGIN: origin, MONY_PAGE_PORT: '0' });
  t.after(upstream.close);
  const draft = store.draft('owner', 'Synthetic agenda | Confirm details');
  const page = upstream.publish('owner', draft.version);
  assert.equal(await upstream.verify(origin, page.path, draft.html), true);
  assert.equal(await upstream.verify(origin, page.path, `${draft.html} extra`), false);
  assert.equal(await upstream.revoke('other', page.path), false);
  assert.equal(await upstream.revoke('owner', page.path), true);
  assert.equal((await fetch(origin + page.path)).status, 404);
  await upstream.close();
  assert.equal((await fetch(origin + page.path)).status, 502);
});
